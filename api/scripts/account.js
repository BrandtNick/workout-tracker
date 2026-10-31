// Create an account or rotate its credentials while preserving its ID/history.
// Passwords are read from stdin, never command-line arguments or logs.
import {MongoClient} from 'mongodb';
import bcrypt from 'bcryptjs';
import {credentialsSchema} from '../src/domain.js';

const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
if (!args.includes('--username') || !value('--username')) throw new Error('Usage: account.js --username NAME [--rename NEW_NAME], with the new password on stdin');
const username = value('--username').toLowerCase();
const newName = (args.includes('--rename') ? value('--rename') : username)?.toLowerCase();
let password = '';
for await (const chunk of process.stdin) {
  password += chunk;
  if (Buffer.byteLength(password) > 1024) throw new Error('Password input is too long');
}
password = password.replace(/\r?\n$/, '');
const credentials = credentialsSchema.parse({username: newName, password});
if (password.length < 12 || Buffer.byteLength(password) > 72) throw new Error('Use a password of at least 12 characters and at most 72 UTF-8 bytes');
const client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
try {
  await client.connect();
  const db = client.db(process.env.DATABASE_NAME || 'workout_tracker');
  const users = db.collection('users');
  await users.createIndex({username: 1}, {unique: true});
  const existing = await users.findOne({username});
  const hash = await bcrypt.hash(credentials.password, 12);
  if (existing) {
    await users.updateOne({_id: existing._id}, {$set: {username: credentials.username, password: hash}});
    for await (const session of db.collection('sessions').find({})) {
      try {
        const data = typeof session.session === 'string' ? JSON.parse(session.session) : session.session;
        if (data?.userId === existing._id.toString()) await db.collection('sessions').deleteOne({_id: session._id});
      } catch { /* Expired or invalid session records do not affect credential rotation. */ }
    }
    console.log(`Updated ${credentials.username}; account ID and workout history preserved. Sign in again on your devices.`);
  } else {
    if (args.includes('--rename')) throw new Error('The account to rename does not exist');
    await users.insertOne({username: credentials.username, password: hash, timezone: 'Europe/Stockholm', streakAnchor: null});
    console.log(`Created account ${credentials.username}.`);
  }
} finally {await client.close();}
