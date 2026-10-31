import {MongoClient, BSON} from 'mongodb';
import {importLegacyWeights} from '../src/legacy-weights.js';
const chunks = [];
let size = 0;
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 100 * 1024 * 1024) throw new Error('Weight snapshot exceeds 100 MB');
  chunks.push(chunk);
}
const snapshot = BSON.EJSON.parse(Buffer.concat(chunks).toString('utf8'), {relaxed: true});
const client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
try {
  await client.connect();
  console.log(JSON.stringify(await importLegacyWeights(client.db(process.env.DATABASE_NAME || 'workout_tracker'), snapshot,
    {username: process.env.WORKOUT_USERNAME, apply: process.argv.includes('--apply')})));
} finally {await client.close();}
