import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
import {buildApp} from '../src/app.js';

let client, db, app, aliceCookie, bobCookie;
const cardio = {title: 'Walk', type: 'cardio', activity: 'walking', startedAt: '2026-01-01T09:00:00Z', status: 'completed', durationSeconds: 1800};
const cookieOf = response => {
  const cookies = response.headers['set-cookie'];
  return (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
};
before(async () => {
  client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
  await client.connect();
  db = client.db(`workout_tracker_test_${process.pid}`);
  app = await buildApp(db);
  const alice = await app.inject({method: 'POST', url: '/api/v1/users', payload: {username: 'alice', password: 'secret'}});
  assert.equal(alice.statusCode, 201);
  assert.equal(alice.json().password, undefined);
  aliceCookie = cookieOf(alice);
  const bob = await app.inject({method: 'POST', url: '/api/v1/users', payload: {username: 'bob', password: 'secret'}});
  bobCookie = cookieOf(bob);
});
after(async () => {await app?.close(); if (db) await db.dropDatabase(); await client?.close();});
test('all data routes require a session', async () => {
  for (const route of ['workouts', 'weights', 'exercises', 'streak', 'progress', 'users/me']) {
    assert.equal((await app.inject(`/api/v1/${route}`)).statusCode, 401);
  }
  assert.equal((await app.inject({method: 'POST', url: '/api/v1/workouts', payload: cardio})).statusCode, 401);
});
test('walking CRUD, user isolation, and session destruction', async () => {
  const created = await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload: {...cardio, userId: 'bob'}});
  assert.equal(created.statusCode, 201);
  const id = created.json()._id;
  assert.equal(created.json().userId, undefined);
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await app.inject({method, url: `/api/v1/workouts/${id}`, headers: {cookie: bobCookie}, ...(method === 'PUT' ? {payload: cardio} : {})});
    assert.equal(response.statusCode, 404);
  }
  assert.equal((await app.inject({url: '/api/v1/workouts', headers: {cookie: bobCookie}})).json().total, 0);
  const updated = await app.inject({method: 'PUT', url: `/api/v1/workouts/${id}`, headers: {cookie: aliceCookie}, payload: {...cardio, durationSeconds: 2400}});
  assert.equal(updated.json().durationSeconds, 2400);
  assert.equal((await app.inject({method: 'DELETE', url: `/api/v1/workouts/${id}`, headers: {cookie: aliceCookie}})).statusCode, 200);
});
test('validation rejects negative load/duration, completed drafts, and future sessions', async () => {
  for (const payload of [
    {...cardio, durationSeconds: -5}, {...cardio, durationSeconds: 0},
    {...cardio, startedAt: '2099-01-01T00:00:00Z'},
    {type: 'strength', title: 'Squat', status: 'completed', startedAt: cardio.startedAt, exercises: [{name: 'Squat', sets: [{weight: -10, reps: 8, completed: true}]}]},
  ]) assert.equal((await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload})).statusCode, 400);
});
test('drafts save without counting; completing two different sessions counts the day once', async () => {
  const draft = await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload: {...cardio, status: 'draft', durationSeconds: 0}});
  assert.equal(draft.statusCode, 201);
  let streak = await app.inject({url: '/api/v1/streak', headers: {cookie: aliceCookie}});
  assert.equal(streak.json().activeDays, 0);
  await app.inject({method: 'PUT', url: `/api/v1/workouts/${draft.json()._id}`, headers: {cookie: aliceCookie}, payload: cardio});
  await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload: {...cardio, activity: 'bike'}});
  streak = await app.inject({url: '/api/v1/streak', headers: {cookie: aliceCookie}});
  assert.equal(streak.json().activeDays, 1);
  assert.equal(streak.json().completedSessions, 2);
});
test('weight data is private and logout revokes its session', async () => {
  assert.equal((await app.inject({method: 'POST', url: '/api/v1/weights', headers: {cookie: aliceCookie}, payload: {weight: 82, timestamp: cardio.startedAt}})).statusCode, 201);
  assert.equal((await app.inject({url: '/api/v1/weights', headers: {cookie: bobCookie}})).json().length, 0);
  const login = await app.inject({method: 'POST', url: '/api/v1/auth', payload: {username: 'alice', password: 'secret'}});
  assert.equal(login.statusCode, 200);
  const cookie = cookieOf(login);
  assert.equal((await app.inject({url: '/api/v1/users/me', headers: {cookie}})).json().password, undefined);
  await app.inject({method: 'DELETE', url: '/api/v1/auth', headers: {cookie}});
  assert.equal((await app.inject({url: '/api/v1/weights', headers: {cookie}})).statusCode, 401);
});

test('historical unknowns stay unknown in progress and are editable only on trusted imported records', async () => {
  const user = await db.collection('users').findOne({username: 'alice'});
  const historical = {...cardio, durationSeconds: null, userId: user._id.toString(), import: {source: 'discord'}, notes: 'Original distance-only ride'};
  const result = await db.collection('workouts').insertOne(historical);
  assert.equal((await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload: historical})).statusCode, 400);
  const updated = await app.inject({method: 'PUT', url: `/api/v1/workouts/${result.insertedId}`, headers: {cookie: aliceCookie}, payload: {...historical, notes: 'Reviewed original ride'}});
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().durationSeconds, null);
  await db.collection('workouts').insertOne({userId: user._id.toString(), type: 'strength', title: 'Historical strength', startedAt: new Date(cardio.startedAt), status: 'completed', notes: '', import: {source: 'discord'}, exercises: [
    {name: 'Unknown load exercise', notes: '', sets: [{weight: null, reps: 12, completed: true}]},
  ]});
  const progress = (await app.inject({url: '/api/v1/progress', headers: {cookie: aliceCookie}})).json();
  const exercise = progress.strength.find(e => e.name === 'Unknown load exercise');
  assert.equal(exercise.bestWeight, null);
  assert.deepEqual(exercise.history, []);
  assert.equal(progress.cardio.walking.missingDuration, 1);
});

test('conditioning can record a circuit without inventing a duration', async () => {
  const response = await app.inject({method: 'POST', url: '/api/v1/workouts', headers: {cookie: aliceCookie}, payload: {
    ...cardio, activity: 'conditioning', title: 'Home circuit', notes: 'High knees, twists and uppercuts · 3x90', durationSeconds: null,
  }});
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().durationSeconds, null);
});
