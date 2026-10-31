import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {MongoClient, ObjectId} from 'mongodb';
import bcrypt from 'bcryptjs';
import {readConfig} from '../src/config.js';
import {buildApp} from '../src/app.js';
import {createMongoSessionStore} from '../src/session-store.js';

const production = {NODE_ENV: 'production', SESSION_SECRET: '9d8e7f6a'.repeat(8), COOKIE_SECURE: 'true', TRUST_PROXY: 'uniquelocal'};
let client, db, restored, app, store;
before(async () => {
  client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
  await client.connect();
  db = client.db(`workout_tracker_production_test_${process.pid}`);
  restored = client.db(`workout_tracker_restore_test_${process.pid}`);
  await db.collection('users').insertOne({_id: new ObjectId(), username: 'owner', password: await bcrypt.hash('long-test-password', 4), timezone: 'Europe/Stockholm'});
  await db.collection('weights').insertOne({timestamp: new Date('2026-10-30T12:00:00Z'), weight: 96.8, metadata: {userId: 'owner'}});
  store = await createMongoSessionStore(db);
  app = await buildApp(db, {env: production, authLimit: 3, store});
  app.get('/test-client-address', request => ({ip: request.ip, protocol: request.protocol}));
});
after(async () => {await app?.close(); await db?.dropDatabase(); await restored?.dropDatabase(); await client?.close();});

test('production rejects example secrets, insecure cookies and missing proxy trust', () => {
  assert.throws(() => readConfig({NODE_ENV: 'production'}), /SESSION_SECRET/);
  assert.throws(() => readConfig({...production, SESSION_SECRET: 'replace-with-a-random-secret-before-starting'}), /SESSION_SECRET/);
  assert.throws(() => readConfig({...production, COOKIE_SECURE: 'false'}), /COOKIE_SECURE/);
  assert.throws(() => readConfig({...production, TRUST_PROXY: 'false'}), /TRUST_PROXY/);
  assert.throws(() => readConfig({...production, TRUST_PROXY: 'true'}), /TRUST_PROXY/);
  assert.equal(readConfig(production).allowRegistration, false);
  assert.equal(readConfig({}).allowRegistration, true);
});

test('personal production deployments hide and reject public registration', async () => {
  assert.deepEqual((await app.inject({url: '/api/v1/auth/options'})).json(), {registrationEnabled: false});
  assert.equal((await app.inject({method: 'POST', url: '/api/v1/users', payload: {username: 'visitor', password: 'password'}})).statusCode, 403);
});

test('HTTPS through trusted Docker proxies sets a secure usable session cookie', async () => {
  const response = await app.inject({method: 'POST', url: '/api/v1/auth', remoteAddress: '172.18.0.2', headers: {'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.10, 172.18.0.1'}, payload: {username: 'owner', password: 'long-test-password'}});
  assert.equal(response.statusCode, 200);
  const cookie = response.headers['set-cookie'];
  assert.match(cookie, /Secure/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  const me = await app.inject({url: '/api/v1/users/me', headers: {cookie: cookie.split(';')[0]}});
  assert.equal(me.json().username, 'owner');
});

test('login attempts are limited by client IP behind the proxies', async () => {
  const request = {method: 'POST', url: '/api/v1/auth', remoteAddress: '172.18.0.2', headers: {'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.99, 172.18.0.1'}, payload: {username: 'owner', password: 'wrong-password'}};
  for (let i = 0; i < 3; i++) assert.equal((await app.inject(request)).statusCode, 401);
  const response = await app.inject(request);
  assert.equal(response.statusCode, 429);
  assert.ok(response.headers['retry-after']);
});

test('forwarded headers from untrusted peers cannot spoof the client IP or HTTPS', async () => {
  const response = await app.inject({url: '/test-client-address', remoteAddress: '198.51.100.77', headers: {'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.10'}});
  assert.deepEqual(response.json(), {ip: '198.51.100.77', protocol: 'http'});
});

const stored = (method, ...args) => new Promise((resolve, reject) => store[method](...args, (error, result) => error ? reject(error) : resolve(result)));
test('Mongo sessions atomically reject stale generations and cannot resurrect after logout', async () => {
  const id = 'atomic-session-test';
  const session = generation => ({cookie: {expires: new Date(Date.now() + 60000)}, userId: 'owner', __fastifySessionMetadata: {generation}});
  await stored('set', id, session('first'));
  const results = await Promise.allSettled([stored('compareAndSet', id, 'first', session('second')), stored('compareAndSet', id, 'first', session('third'))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'ENOENT');
  const current = await stored('get', id);
  await stored('destroy', id);
  await assert.rejects(stored('compareAndSet', id, current.__fastifySessionMetadata.generation, session('fourth')), {code: 'ENOENT'});
  assert.equal(await stored('get', id), null);
  await db.collection('sessions').insertOne({_id: 'expired-test', expires: new Date(Date.now() - 1000), session: session('expired')});
  assert.equal(await stored('get', 'expired-test'), null);
});

const command = (script, database, args = [], input = '') => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [`scripts/${script}`, ...args], {env: {...process.env, DATABASE_NAME: database}});
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => {stdout += chunk;});
  child.stderr.on('data', chunk => {stderr += chunk;});
  child.on('error', reject);
  child.on('close', code => resolve({code, stdout, stderr}));
  child.stdin.end(input);
});

test('application-data transfer preserves BSON types and refuses to overwrite data', async () => {
  assert.equal((await command('data.js', restored.databaseName, ['status'])).stdout.trim(), 'empty');
  assert.equal((await command('data.js', db.databaseName, ['status'])).stdout.trim(), 'ready');
  const exported = await command('data.js', db.databaseName, ['export']);
  assert.equal(exported.code, 0, exported.stderr);
  const imported = await command('data.js', restored.databaseName, ['restore'], exported.stdout);
  assert.equal(imported.code, 0, imported.stderr);
  assert.equal((await command('data.js', restored.databaseName, ['status'])).stdout.trim(), 'ready');
  const sourceUser = await db.collection('users').findOne({username: 'owner'});
  assert.deepEqual(await restored.collection('users').findOne({username: 'owner'}), sourceUser);
  const weight = await restored.collection('weights').findOne({});
  assert.ok(weight._id instanceof ObjectId);
  assert.ok(weight.timestamp instanceof Date);
  assert.equal(weight.weight, 96.8);
  const second = await command('data.js', restored.databaseName, ['restore'], exported.stdout);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr, /Restore refused/);
  const damaged = exported.stdout.replace('96.8', '96.9');
  const invalid = await command('data.js', restored.databaseName, ['restore'], damaged);
  assert.notEqual(invalid.code, 0);
  assert.match(invalid.stderr, /checksum/);
});

test('credential rotation preserves account ownership and revokes old sessions', async () => {
  const owner = await restored.collection('users').findOne({username: 'owner'});
  await restored.collection('sessions').insertOne({_id: 'old-session', session: JSON.stringify({userId: owner._id.toString()})});
  const result = await command('account.js', restored.databaseName, ['--username', 'owner', '--rename', 'athlete'], 'new-long-test-password\n');
  assert.equal(result.code, 0, result.stderr);
  const updated = await restored.collection('users').findOne({username: 'athlete'});
  assert.equal(updated._id.toString(), owner._id.toString());
  assert.ok(await bcrypt.compare('new-long-test-password', updated.password));
  assert.equal(await restored.collection('sessions').countDocuments({}), 0);
  assert.equal(await restored.collection('weights').countDocuments({}), 1);
});
