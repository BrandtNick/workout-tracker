import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {MongoClient, BSON} from 'mongodb';
import {parseDiscordLog} from './discord-parser.js';
import {calculateStreak} from '../src/domain.js';

const {values} = parseArgs({options: {
  file: {type: 'string'}, supplement: {type: 'string'}, username: {type: 'string'},
  'stdin-json': {type: 'boolean'}, apply: {type: 'boolean'}, 'replace-demo': {type: 'boolean'},
}});
if (!values.username) throw new Error('Provide --username to select the account explicitly');
let source, supplement = '';
if (values['stdin-json']) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  ({source, supplement = ''} = JSON.parse(Buffer.concat(chunks).toString('utf8')));
} else {
  if (!values.file) throw new Error('Provide --file and optionally --supplement, or --stdin-json');
  source = await fs.readFile(values.file, 'utf8');
  if (values.supplement) supplement = await fs.readFile(values.supplement, 'utf8');
}
if (typeof source !== 'string' || typeof supplement !== 'string') throw new Error('Invalid source input');
const parsed = parseDiscordLog(source, {supplement});
const digest = createHash('sha256').update(source).update('\0').update(supplement).digest('hex').slice(0, 16);
const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../imports/discord');
await fs.mkdir(directory, {recursive: true});
await fs.writeFile(path.join(directory, `source-${digest}.txt`), source);
await fs.writeFile(path.join(directory, `supplement-${digest}.txt`), supplement);
await fs.writeFile(path.join(directory, `prepared-${digest}.json`), JSON.stringify(parsed, null, 2));

const client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
try {
  await client.connect();
  const db = client.db(process.env.DATABASE_NAME || 'workout_tracker');
  const user = await db.collection('users').findOne({username: values.username.toLowerCase()});
  if (!user) throw new Error('Account not found; create the account before importing');
  const userId = user._id.toString();
  const owner = {userId};
  const demoWorkouts = values['replace-demo'] ? await db.collection('workouts').find({...owner, seed: 'workout-demo-v1'}).toArray() : [];
  const demoWeights = values['replace-demo'] ? await db.collection('weights').find({'metadata.userId': userId, 'metadata.seed': 'workout-demo-v1'}).toArray() : [];
  const replacingDemo = values['replace-demo'] && (demoWorkouts.length > 0 || demoWeights.length > 0);
  const existingKeys = new Set((await db.collection('workouts').find({...owner, importKey: {$exists: true}}, {projection: {importKey: 1}}).toArray()).map(item => item.importKey));
  const existingWeightKeys = new Set((await db.collection('weights').find({'metadata.userId': userId, importKey: {$exists: true}}, {projection: {importKey: 1}}).toArray()).map(item => item.importKey));
  const existingSessions = await db.collection('workouts').find({...owner, ...(values['replace-demo'] ? {seed: {$ne: 'workout-demo-v1'}} : {})}).toArray();
  // Actual dated history takes precedence over a sample streak anchor.
  // An explicit replace-demo run archives the old profile too.
  const simulated = calculateStreak([
    ...existingSessions,
    ...parsed.workouts.filter(w => !existingKeys.has(w.importKey)),
  ], {...user, ...(replacingDemo ? {streakAnchor: null} : {})});
  const summary = {
    username: user.username, digest, mode: values.apply ? 'apply' : 'preview',
    entries: parsed.report.entries, dateRange: parsed.report.dateRange,
    distinctRecordedDates: parsed.report.distinctRecordedDates,
    missingDates: parsed.report.missingDates, sessions: parsed.workouts.length,
    newSessions: parsed.workouts.filter(w => !existingKeys.has(w.importKey)).length,
    alreadyImported: parsed.workouts.filter(w => existingKeys.has(w.importKey)).length,
    cardioActivities: parsed.report.cardioActivities, strengthSessions: parsed.report.strengthSessions,
    bodyWeights: parsed.weights.length, newBodyWeights: parsed.weights.filter(w => !existingWeightKeys.has(w.importKey)).length,
    unknownDurations: parsed.report.cardioWithoutDuration, noteOnlyStrength: parsed.report.noteOnlyStrength,
    dateReview: parsed.report.unresolved, mergedCopies: parsed.report.mergedCopies,
    demoWorkoutsToArchive: demoWorkouts.length, demoWeightsToArchive: demoWeights.length,
    projectedStreak: {current: simulated.current, longest: simulated.longest, today: simulated.today, todayLogged: simulated.todayLogged},
    report: `api/imports/discord/report-${digest}.json`,
  };
  if (values.apply) {
    const backupId = `discord:${userId}:${digest}`;
    const backup = {backupId, userId, createdAt: new Date(), user, demoWorkouts, demoWeights};
    await db.collection('importBackups').updateOne({backupId}, {$setOnInsert: backup}, {upsert: true});
    const storedBackup = await db.collection('importBackups').findOne({backupId});
    await fs.writeFile(path.join(directory, `backup-${digest}.ejson`), BSON.EJSON.stringify(storedBackup, {relaxed: false}));
    await db.collection('workouts').createIndex({userId: 1, importKey: 1}, {unique: true, partialFilterExpression: {importKey: {$exists: true}}});
    await db.collection('weights').createIndex({'metadata.userId': 1, importKey: 1}, {unique: true, partialFilterExpression: {importKey: {$exists: true}}});
    const now = new Date();
    if (parsed.workouts.length) await db.collection('workouts').bulkWrite(parsed.workouts.map(workout => ({updateOne: {
      filter: {userId, importKey: workout.importKey},
      update: {$setOnInsert: {...workout, userId, startedAt: new Date(workout.startedAt), createdAt: now, updatedAt: now}},
      upsert: true,
    }})));
    if (parsed.weights.length) await db.collection('weights').bulkWrite(parsed.weights.map(weight => ({updateOne: {
      filter: {'metadata.userId': userId, importKey: weight.importKey},
      update: {$setOnInsert: {...weight, timestamp: new Date(weight.timestamp), metadata: {userId}}},
      upsert: true,
    }})));
    const keys = parsed.workouts.map(w => w.importKey);
    const savedCount = await db.collection('workouts').countDocuments({userId, importKey: {$in: keys}});
    if (savedCount !== keys.length) throw new Error('Verification failed; demo records have not been removed');
    const names = [...new Set(parsed.workouts.filter(w => w.type === 'strength').flatMap(w => w.exercises.map(e => e.name)))];
    for (const name of names) await db.collection('exercises').updateOne({userId, key: name.toLowerCase()}, {$setOnInsert: {name}}, {upsert: true});
    await db.collection('users').updateOne({_id: user._id}, {$set: {
      'imports.discord': {digest, importedAt: now, entries: parsed.report.entries, sourceSha256: parsed.report.sourceSha256},
      ...(replacingDemo ? {streakAnchor: null} : {}),
    }});
    // Only the exact fake seed records selected and archived above are removed.
    // Manually logged sessions and body weights are never part of this filter.
    if (demoWorkouts.length) await db.collection('workouts').deleteMany({userId, _id: {$in: demoWorkouts.map(w => w._id)}, seed: 'workout-demo-v1'});
    if (demoWeights.length) await db.collection('weights').deleteMany({'metadata.userId': userId, _id: {$in: demoWeights.map(w => w._id)}, 'metadata.seed': 'workout-demo-v1'});
    const [savedWorkouts, savedUser] = await Promise.all([
      db.collection('workouts').find({userId}).toArray(), db.collection('users').findOne({_id: user._id}),
    ]);
    const actual = calculateStreak(savedWorkouts, savedUser);
    summary.actualStreak = {current: actual.current, longest: actual.longest, activeDays: actual.activeDays, completedSessions: actual.completedSessions};
    summary.backup = `api/imports/discord/backup-${digest}.ejson`;
  }
  await fs.writeFile(path.join(directory, `report-${digest}.json`), JSON.stringify({...summary, audit: parsed.report}, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  if (!values.apply) console.info('Preview only. No database records changed. Add --apply to import, and --replace-demo only when replacing the sample data.');
} finally {await client.close();}
