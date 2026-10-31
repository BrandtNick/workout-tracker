import {MongoClient} from 'mongodb';
import {buildApp} from './app.js';
import bcrypt from 'bcryptjs';
import {readConfig} from './config.js';
import {createMongoSessionStore} from './session-store.js';

const config = readConfig();
const mongoUrl = process.env.MONGO_URL || 'mongodb://mongodb:27017';
const dbName = process.env.DATABASE_NAME || 'workout_tracker';
const client = new MongoClient(mongoUrl);
await client.connect();
if (config.production) {
  const demo = await client.db(dbName).collection('users').findOne({username: 'test'});
  if (demo && await bcrypt.compare('test', demo.password)) {
    await client.close();
    throw new Error('Change the imported test account password with scripts/account.js before starting production');
  }
}
const store = await createMongoSessionStore(client.db(dbName));
const app = await buildApp(client.db(dbName), {store, logger: true});
app.addHook('onClose', async () => {await client.close();});
await app.listen({host: '0.0.0.0', port: Number(process.env.PORT || 3001)});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {await app.close(); process.exit(0);});
