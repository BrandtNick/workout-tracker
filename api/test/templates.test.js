import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
import {buildApp} from '../src/app.js';

let client, db, app, ownerCookie, otherCookie;
const cookieOf = response => {
  const cookies = response.headers['set-cookie'];
  return (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
};
const routine = {
  name: 'Pull', plan: {title: 'Old workout name', type: 'strength', notes: 'Keep a controlled tempo',
    exercises: [{name: 'Barbell row', notes: 'Alternate grip', sets: [{weight: 30, reps: 8, completed: true}, {weight: null, reps: 10, completed: true}]}]},
};
const invoke = (method, url, payload, cookie = ownerCookie) => app.inject({method, url: `/api/v1${url}`, headers: {cookie}, ...(payload !== undefined ? {payload} : {})});
before(async () => {
  client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
  await client.connect();
  db = client.db(`workout_tracker_templates_test_${process.pid}`);
  app = await buildApp(db);
  ownerCookie = cookieOf(await app.inject({method: 'POST', url: '/api/v1/users', payload: {username: 'owner', password: 'test-pass'}}));
  otherCookie = cookieOf(await app.inject({method: 'POST', url: '/api/v1/users', payload: {username: 'other', password: 'test-pass'}}));
});
after(async () => {await app?.close(); if (db) await db.dropDatabase(); await client?.close();});

test('templates require authentication for reads, writes and starts', async () => {
  for (const method of ['GET', 'POST']) {
    assert.equal((await app.inject({method, url: '/api/v1/templates', ...(method === 'POST' ? {payload: routine} : {})})).statusCode, 401);
  }
  assert.equal((await app.inject({method: 'POST', url: '/api/v1/templates/000000000000000000000000/start'})).statusCode, 401);
});

test('templates strip historical metadata, clear completion and use case-insensitive per-user names', async () => {
  const response = await invoke('POST', '/templates', {...routine, userId: 'other', plan: {...routine.plan, startedAt: '2025-01-01', status: 'completed', import: {source: 'discord'}, _id: 'stale'}});
  assert.equal(response.statusCode, 201);
  const saved = response.json();
  assert.equal(saved.userId, undefined);
  assert.equal(saved.plan.title, 'Pull');
  for (const key of ['startedAt', 'status', 'import', '_id']) assert.equal(saved.plan[key], undefined);
  assert.ok(saved.plan.exercises[0].sets.every(s => s.completed === false));
  assert.equal(saved.plan.exercises[0].sets[1].weight, null);
  assert.equal((await invoke('POST', '/templates', {...routine, name: ' pull '})).statusCode, 409);
  assert.equal((await invoke('POST', '/templates', routine, otherCookie)).statusCode, 201);
});

test('other users cannot inspect, change, delete or start a template', async () => {
  const template = (await invoke('GET', '/templates')).json()[0];
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await invoke(method, `/templates/${template._id}`, method === 'PUT' ? routine : undefined, otherCookie);
    assert.equal(response.statusCode, 404);
  }
  assert.equal((await invoke('POST', `/templates/${template._id}/start`, undefined, otherCookie)).statusCode, 404);
});

test('starting creates an independent fresh draft and does not increment streak or modify template', async () => {
  const template = (await invoke('GET', '/templates')).json()[0];
  const original = (await invoke('GET', `/templates/${template._id}`)).json();
  const before = Date.now();
  const first = (await invoke('POST', `/templates/${template._id}/start`)).json();
  const second = (await invoke('POST', `/templates/${template._id}/start`)).json();
  assert.notEqual(first._id, second._id);
  assert.equal(first.status, 'draft');
  assert.equal(first.templateId, template._id);
  assert.ok(Date.parse(first.startedAt) >= before);
  assert.ok(first.exercises[0].sets.every(s => !s.completed));
  assert.equal((await invoke('GET', '/streak')).json().activeDays, 0);
  const edited = {...first, title: 'Today only', exercises: first.exercises.map(e => ({...e, sets: [{weight: 50, reps: 6, completed: false}]}))};
  assert.equal((await invoke('PUT', `/workouts/${first._id}`, edited)).statusCode, 200);
  assert.deepEqual((await invoke('GET', `/templates/${template._id}`)).json(), original);
});

test('editing or deleting a routine does not rewrite existing drafts or history', async () => {
  const template = (await invoke('GET', '/templates')).json()[0];
  const draft = (await invoke('POST', `/templates/${template._id}/start`)).json();
  const update = await invoke('PUT', `/templates/${template._id}`, {...routine, name: 'Pull updated', plan: {...routine.plan, exercises: [{name: 'Deadlift', notes: '', sets: [{weight: 70, reps: 5}]}]}});
  assert.equal(update.statusCode, 200);
  assert.deepEqual((await invoke('GET', `/workouts/${draft._id}`)).json(), draft);
  assert.equal((await invoke('POST', `/templates/${template._id}/start`)).json().exercises[0].name, 'Deadlift');
  assert.equal((await invoke('DELETE', `/templates/${template._id}`)).statusCode, 200);
  assert.equal((await invoke('GET', `/workouts/${draft._id}`)).statusCode, 200);
  assert.equal((await invoke('POST', `/templates/${template._id}/start`)).statusCode, 404);
});

test('conditioning templates preserve drill notation and start with unknown duration', async () => {
  const payload = {name: 'Home circuit', plan: {title: 'Circuit', type: 'cardio', activity: 'conditioning', durationSeconds: null, notes: 'hk, hk slag, tvist, uc 3kg 3x90'}};
  const saved = await invoke('POST', '/templates', payload);
  assert.equal(saved.statusCode, 201);
  const draft = (await invoke('POST', `/templates/${saved.json()._id}/start`)).json();
  assert.equal(draft.activity, 'conditioning');
  assert.equal(draft.durationSeconds, null);
  assert.equal(draft.notes, payload.plan.notes);
  assert.equal((await invoke('PUT', `/workouts/${draft._id}`, {...draft, status: 'completed'})).statusCode, 200);
});

test('normal cardio templates keep targets, while malformed routines are rejected', async () => {
  const saved = await invoke('POST', '/templates', {name: 'Easy walk', plan: {title: 'Walk', type: 'cardio', activity: 'walking', notes: '', durationSeconds: 1800, distanceKm: 3}});
  const draft = (await invoke('POST', `/templates/${saved.json()._id}/start`)).json();
  assert.equal(draft.durationSeconds, 1800);
  assert.equal(draft.distanceKm, 3);
  for (const invalid of [
    {...routine, name: ' '}, {...routine, plan: {...routine.plan, exercises: []}},
    {...routine, plan: {...routine.plan, exercises: [{name: 'Squat', sets: []}]}},
    {...routine, plan: {...routine.plan, exercises: [{name: 'Squat', sets: [{weight: -1, reps: 8}]}]}},
  ]) assert.equal((await invoke('POST', '/templates', invalid)).statusCode, 400);
});

test('a distance-only bike routine can be logged without inventing its duration', async () => {
  const template = (await invoke('POST', '/templates', {name: 'Daily 3 km bike', plan: {title: 'Bike', type: 'cardio', activity: 'bike', notes: '', durationSeconds: null, distanceKm: 3}})).json();
  const draft = (await invoke('POST', `/templates/${template._id}/start`)).json();
  assert.equal(draft.durationSeconds, null);
  const completed = await invoke('PUT', `/workouts/${draft._id}`, {...draft, status: 'completed'});
  assert.equal(completed.statusCode, 200);
  assert.equal(completed.json().durationSeconds, null);
  assert.equal(completed.json().distanceKm, 3);
});

test('imported workout suggestions remove day labels and retain circuit instructions without touching source', async () => {
  const owner = await db.collection('users').findOne({username: 'owner'});
  const source = {userId: owner._id.toString(), title: 'Conditioning · Day 400', type: 'cardio', activity: 'conditioning', durationSeconds: null,
    startedAt: new Date('2026-01-01T11:00:00Z'), status: 'completed', notes: 'Discord · Day 400\nOld original message', import: {source: 'discord'},
    drills: [{name: 'High knees', notes: 'hk 3x90', sets: []}, {name: 'Uppercuts', notes: 'uc 3kg 3x90', sets: []}]};
  const {insertedId} = await db.collection('workouts').insertOne(source);
  const before = await db.collection('workouts').findOne({_id: insertedId});
  assert.equal((await invoke('GET', `/workouts/${insertedId}/template-plan`, undefined, otherCookie)).statusCode, 404);
  const suggestion = (await invoke('GET', `/workouts/${insertedId}/template-plan`)).json();
  assert.equal(suggestion.name, 'Conditioning');
  assert.equal(suggestion.plan.notes, 'hk 3x90\nuc 3kg 3x90');
  assert.equal(suggestion.plan.import, undefined);
  assert.equal(suggestion.plan.startedAt, undefined);
  assert.deepEqual(await db.collection('workouts').findOne({_id: insertedId}), before);
});
