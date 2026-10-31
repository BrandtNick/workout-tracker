// Application-data transfer across MongoDB versions; BSON dates/IDs stay typed.
// Restore is limited to an empty database and never overwrites existing records.
import {MongoClient, BSON} from 'mongodb';
import {createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';

const mode = process.argv[2];
if (!['export', 'restore', 'status'].includes(mode)) throw new Error('Usage: data.js export, restore or status');
const collections = ['users', 'workouts', 'weights', 'templates', 'exercises', 'importBackups'];
const digest = value => createHash('sha256').update(BSON.EJSON.stringify(value, {relaxed: false})).digest('hex');
const client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
try {
  await client.connect();
  const db = client.db(process.env.DATABASE_NAME || 'workout_tracker');
  if (mode === 'status') {
    const users = await db.collection('users').countDocuments({});
    if (!users) {
      let records = 0;
      for (const name of collections) records += await db.collection(name).countDocuments({});
      console.log(records ? 'partial' : 'empty');
    } else {
      const demo = await db.collection('users').findOne({username: 'test'});
      console.log(demo && await bcrypt.compare('test', demo.password) ? 'needs-password' : 'ready');
    }
  } else if (mode === 'export') {
    const data = {};
    for (const name of collections) data[name] = await db.collection(name).find({}).sort({_id: 1}).toArray();
    process.stdout.write(BSON.EJSON.stringify({format: 'workout-tracker-data-v1', checksum: digest(data), data}, {relaxed: false}) + '\n');
    console.error('Exported application data. This file includes password hashes and personal history; keep it private.');
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 100 * 1024 * 1024) throw new Error('Backup exceeds the 100 MB transfer limit');
      chunks.push(chunk);
    }
    const backup = BSON.EJSON.parse(Buffer.concat(chunks).toString('utf8'), {relaxed: false});
    if (backup.format !== 'workout-tracker-data-v1' || !backup.data || backup.checksum !== digest(backup.data)) throw new Error('Invalid backup format or checksum');
    if (Object.keys(backup.data).sort().join(',') !== [...collections].sort().join(',')) throw new Error('Backup collections do not match');
    for (const name of collections) {
      if (!Array.isArray(backup.data[name])) throw new Error(`Invalid collection ${name}`);
      if (await db.collection(name).countDocuments({})) throw new Error(`Restore refused: ${name} is not empty`);
    }
    for (const name of collections) {
      const documents = backup.data[name];
      if (documents.length) await db.collection(name).insertMany(documents);
      const restored = await db.collection(name).find({}).sort({_id: 1}).toArray();
      if (digest(restored) !== digest(documents)) throw new Error(`Verification failed for ${name}`);
      console.error(`Restored and verified ${name}: ${documents.length} records`);
    }
    await db.collection('sessions').deleteMany({});
    console.error('Restore complete. Sessions are not transferred; sign in again. Start the API to create its indexes.');
  }
} finally {await client.close();}
