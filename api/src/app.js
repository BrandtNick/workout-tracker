import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import session from '@fastify/session';
import rateLimit from '@fastify/rate-limit';
import bcrypt from 'bcryptjs';
import {ObjectId} from 'mongodb';
import {z} from 'zod';
import {DEFAULT_EXERCISES, credentialsSchema, workoutSchema, historicalWorkoutSchema, settingsSchema, calculateStreak, localDate} from './domain.js';
import {planFromWorkout, templateSchema, workoutFromTemplate} from './templates.js';
import {readConfig} from './config.js';

const PREFIX = '/api/v1';
const profile = user => ({
  _id: user._id.toString(), username: user.username,
  timezone: user.timezone || 'Europe/Stockholm', streakAnchor: user.streakAnchor || null,
});
const objectId = value => {
  if (!ObjectId.isValid(value)) throw Object.assign(new Error('Not found'), {statusCode: 404});
  return new ObjectId(value);
};
const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
  type: z.enum(['strength', 'cardio']).optional(),
  status: z.enum(['completed', 'draft']).optional(),
});

export const buildApp = async (db, options = {}) => {
  const config = readConfig(options.env ?? process.env);
  const app = Fastify({logger: options.logger ?? false, bodyLimit: 1024 * 1024, trustProxy: config.trustProxy});
  await app.register(cookie);
  await app.register(rateLimit, {global: false});
  await app.register(session, {
    secret: options.secret || config.secret,
    cookieName: 'workout_session',
    cookie: {secure: config.secureCookies, httpOnly: true, sameSite: 'lax', maxAge: 30 * 86400000, path: '/'},
    ...(options.store ? {store: options.store} : {}),
    saveUninitialized: false,
  });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({message: error.issues[0]?.message || 'Invalid input'});
    if (error.code === 11000) return reply.code(409).send({message: 'That name is already taken'});
    const status = error.statusCode || 500;
    if (status >= 500) req.log.error(error);
    return reply.code(status).send({message: status >= 500 ? 'Unable to complete the request' : error.message});
  });
  const users = db.collection('users');
  const workouts = db.collection('workouts');
  const weights = db.collection('weights');
  const exercises = db.collection('exercises');
  const templates = db.collection('templates');
  await users.createIndex({username: 1}, {unique: true});
  await workouts.createIndex({userId: 1, startedAt: -1});
  await weights.createIndex({'metadata.userId': 1, timestamp: 1});
  await exercises.createIndex({userId: 1, key: 1}, {unique: true});
  await templates.createIndex({userId: 1, nameKey: 1}, {unique: true});

  const authorize = async (req, reply) => {
    if (!req.session.userId) return reply.code(401).send({message: 'Please sign in'});
    req.ownerId = req.session.userId;
  };
  const establishSession = async (req, user) => {
    await req.session.regenerate();
    req.session.userId = user._id.toString();
  };
  const authLimit = {config: {rateLimit: {max: options.authLimit ?? (config.production ? 10 : 1000), timeWindow: '1 minute'}}};
  app.get('/health', async () => {await db.command({ping: 1}); return {ok: true};});
  app.get(`${PREFIX}/auth/options`, async () => ({registrationEnabled: config.allowRegistration}));
  app.post(`${PREFIX}/users`, authLimit, async (req, reply) => {
    if (!config.allowRegistration) return reply.code(403).send({message: 'Account registration is disabled'});
    const body = credentialsSchema.parse(req.body);
    const user = {username: body.username.toLowerCase(), password: await bcrypt.hash(body.password, 10), timezone: 'Europe/Stockholm', streakAnchor: null};
    const result = await users.insertOne(user);
    user._id = result.insertedId;
    await establishSession(req, user);
    return reply.code(201).send(profile(user));
  });
  app.post(`${PREFIX}/auth`, authLimit, async (req, reply) => {
    const body = credentialsSchema.parse(req.body);
    const user = await users.findOne({username: body.username.toLowerCase()});
    if (!user || !await bcrypt.compare(body.password, user.password)) {
      return reply.code(401).send({message: 'Incorrect username or password'});
    }
    await establishSession(req, user);
    return profile(user);
  });
  app.delete(`${PREFIX}/auth`, async req => {
    await req.session.destroy();
    return {message: 'Signed out'};
  });
  app.get(`${PREFIX}/users/me`, {preHandler: authorize}, async req => {
    const user = await users.findOne({_id: objectId(req.ownerId)});
    if (!user) throw Object.assign(new Error('Please sign in again'), {statusCode: 401});
    return profile(user);
  });
  app.put(`${PREFIX}/settings`, {preHandler: authorize}, async req => {
    const body = settingsSchema.parse(req.body);
    if (body.streakAnchor && body.streakAnchor.date > localDate(new Date(), body.timezone)) {
      throw Object.assign(new Error('The streak date cannot be in the future'), {statusCode: 400});
    }
    await users.updateOne({_id: objectId(req.ownerId)}, {$set: body});
    return profile(await users.findOne({_id: objectId(req.ownerId)}));
  });
  app.get(`${PREFIX}/weights`, {preHandler: authorize}, async req => (
    weights.find({'metadata.userId': req.ownerId}, {projection: {metadata: 0}}).sort({timestamp: 1}).toArray()
  ));
  app.post(`${PREFIX}/weights`, {preHandler: authorize}, async (req, reply) => {
    const body = z.object({weight: z.number().finite().positive().max(1000), timestamp: z.iso.datetime({offset: true})}).parse(req.body);
    const result = await weights.insertOne({...body, timestamp: new Date(body.timestamp), metadata: {userId: req.ownerId}});
    return reply.code(201).send({_id: result.insertedId, ...body});
  });
  app.get(`${PREFIX}/exercises`, {preHandler: authorize}, async req => {
    const custom = await exercises.find({userId: req.ownerId}, {projection: {name: 1}}).sort({name: 1}).toArray();
    return [...new Set([...DEFAULT_EXERCISES, ...custom.map(e => e.name)])].sort();
  });
  app.post(`${PREFIX}/exercises`, {preHandler: authorize}, async (req, reply) => {
    const {name} = z.object({name: z.string().trim().min(1).max(80)}).parse(req.body);
    await exercises.updateOne({userId: req.ownerId, key: name.toLowerCase()}, {$setOnInsert: {name}}, {upsert: true});
    return reply.code(201).send({name});
  });
  app.get(`${PREFIX}/workouts`, {preHandler: authorize}, async req => {
    const {limit, offset, type, status} = pagination.parse(req.query);
    const filter = {userId: req.ownerId, ...(type ? {type} : {}), ...(status ? {status} : {})};
    const [items, total] = await Promise.all([
      workouts.find(filter, {projection: {userId: 0}}).sort({startedAt: -1, _id: -1}).skip(offset).limit(limit).toArray(),
      workouts.countDocuments(filter),
    ]);
    return {items, total, offset, limit};
  });
  app.get(`${PREFIX}/workouts/:id`, {preHandler: authorize}, async (req, reply) => {
    const workout = await workouts.findOne({_id: objectId(req.params.id), userId: req.ownerId}, {projection: {userId: 0}});
    return workout || reply.code(404).send({message: 'Workout not found'});
  });
  app.get(`${PREFIX}/workouts/:id/template-plan`, {preHandler: authorize}, async (req, reply) => {
    const workout = await workouts.findOne({_id: objectId(req.params.id), userId: req.ownerId});
    if (!workout) return reply.code(404).send({message: 'Workout not found'});
    const plan = planFromWorkout(workout);
    return {name: plan.title, plan};
  });
  app.get(`${PREFIX}/templates`, {preHandler: authorize}, async req => (
    templates.find({userId: req.ownerId}, {projection: {userId: 0, nameKey: 0}}).sort({nameKey: 1}).toArray()
  ));
  app.get(`${PREFIX}/templates/:id`, {preHandler: authorize}, async (req, reply) => {
    const template = await templates.findOne({_id: objectId(req.params.id), userId: req.ownerId}, {projection: {userId: 0, nameKey: 0}});
    return template || reply.code(404).send({message: 'Template not found'});
  });
  app.post(`${PREFIX}/templates`, {preHandler: authorize}, async (req, reply) => {
    const body = templateSchema.parse(req.body);
    const now = new Date();
    const document = {...body, userId: req.ownerId, nameKey: body.name.toLowerCase(), createdAt: now, updatedAt: now};
    const result = await templates.insertOne(document);
    return reply.code(201).send({_id: result.insertedId, ...body, createdAt: now, updatedAt: now});
  });
  app.put(`${PREFIX}/templates/:id`, {preHandler: authorize}, async (req, reply) => {
    const filter = {_id: objectId(req.params.id), userId: req.ownerId};
    if (!await templates.findOne(filter)) return reply.code(404).send({message: 'Template not found'});
    const body = templateSchema.parse(req.body);
    const result = await templates.findOneAndUpdate(filter,
      {$set: {...body, nameKey: body.name.toLowerCase(), updatedAt: new Date()}},
      {returnDocument: 'after', projection: {userId: 0, nameKey: 0}},
    );
    return result || reply.code(404).send({message: 'Template not found'});
  });
  app.delete(`${PREFIX}/templates/:id`, {preHandler: authorize}, async (req, reply) => {
    const result = await templates.deleteOne({_id: objectId(req.params.id), userId: req.ownerId});
    return result.deletedCount ? {message: 'Template deleted'} : reply.code(404).send({message: 'Template not found'});
  });
  app.post(`${PREFIX}/templates/:id/start`, {preHandler: authorize}, async (req, reply) => {
    const template = await templates.findOne({_id: objectId(req.params.id), userId: req.ownerId});
    if (!template) return reply.code(404).send({message: 'Template not found'});
    const now = new Date();
    const workout = {...workoutFromTemplate(template, now), userId: req.ownerId, createdAt: now, updatedAt: now};
    const result = await workouts.insertOne(workout);
    const {userId, ...safe} = workout;
    return reply.code(201).send({_id: result.insertedId, ...safe});
  });
  app.post(`${PREFIX}/workouts`, {preHandler: authorize}, async (req, reply) => {
    const body = workoutSchema.parse(req.body);
    const document = {...body, startedAt: new Date(body.startedAt), userId: req.ownerId, createdAt: new Date(), updatedAt: new Date()};
    const result = await workouts.insertOne(document);
    const {userId, ...safe} = document;
    return reply.code(201).send({...safe, _id: result.insertedId});
  });
  app.put(`${PREFIX}/workouts/:id`, {preHandler: authorize}, async (req, reply) => {
    const existing = await workouts.findOne({_id: objectId(req.params.id), userId: req.ownerId});
    if (!existing) return reply.code(404).send({message: 'Workout not found'});
    const body = (existing.import?.source === 'discord' ? historicalWorkoutSchema : workoutSchema).parse(req.body);
    const result = await workouts.findOneAndUpdate(
      {_id: objectId(req.params.id), userId: req.ownerId},
      {$set: {...body, startedAt: new Date(body.startedAt), updatedAt: new Date()}},
      {returnDocument: 'after', projection: {userId: 0}},
    );
    return result || reply.code(404).send({message: 'Workout not found'});
  });
  app.delete(`${PREFIX}/workouts/:id`, {preHandler: authorize}, async (req, reply) => {
    const result = await workouts.deleteOne({_id: objectId(req.params.id), userId: req.ownerId});
    return result.deletedCount ? {message: 'Workout deleted'} : reply.code(404).send({message: 'Workout not found'});
  });
  app.get(`${PREFIX}/streak`, {preHandler: authorize}, async req => {
    const [user, sessions] = await Promise.all([
      users.findOne({_id: objectId(req.ownerId)}),
      workouts.find({userId: req.ownerId, status: 'completed'}, {projection: {status: 1, startedAt: 1}}).toArray(),
    ]);
    return calculateStreak(sessions, user);
  });
  app.get(`${PREFIX}/progress`, {preHandler: authorize}, async req => {
    const sessions = await workouts.find({userId: req.ownerId, status: 'completed'}).sort({startedAt: 1}).toArray();
    const strength = new Map();
    const cardio = Object.fromEntries(['walking', 'running', 'bike', 'conditioning'].map(activity => [activity, {sessions: 0, seconds: 0, km: 0, missingDuration: 0}]));
    for (const workout of sessions) {
      if (workout.type === 'cardio') {
        const summary = cardio[workout.activity];
        summary.sessions++;
        if (workout.durationSeconds === null) summary.missingDuration++;
        else summary.seconds += workout.durationSeconds;
        summary.km += workout.distanceKm || 0;
      } else {
        for (const exercise of workout.exercises) {
          const sets = exercise.sets.filter(s => s.completed);
          if (!sets.length) continue;
          const key = exercise.name.toLowerCase();
          const record = strength.get(key) || {name: exercise.name, bestWeight: null, totalSets: 0, history: []};
          const knownLoads = sets.filter(s => typeof s.weight === 'number');
          record.totalSets += sets.length;
          if (knownLoads.length) {
            const maxWeight = Math.max(...knownLoads.map(s => s.weight));
            record.bestWeight = Math.max(record.bestWeight ?? 0, maxWeight);
            record.history.push({timestamp: workout.startedAt, weight: maxWeight, reps: knownLoads.filter(s => s.weight === maxWeight).reduce((best, s) => Math.max(best, s.reps), 0)});
          }
          strength.set(key, record);
        }
      }
    }
    return {strength: [...strength.values()], cardio, totalSessions: sessions.length};
  });
  return app;
};
