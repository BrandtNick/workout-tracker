import {MongoClient} from 'mongodb';
import bcrypt from 'bcryptjs';
import {localDate} from '../src/domain.js';

const client = new MongoClient(process.env.MONGO_URL || 'mongodb://mongodb:27017');
try {
  await client.connect();
  const db = client.db(process.env.DATABASE_NAME || 'workout_tracker');
  await db.collection('users').createIndex({username: 1}, {unique: true});
  const now = new Date();
  const today = localDate(now, 'Europe/Stockholm');
  const yesterday = new Date(`${today}T09:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const user = await db.collection('users').findOneAndUpdate(
    {username: 'test'},
    {$setOnInsert: {
      password: await bcrypt.hash('test', 10), timezone: 'Europe/Stockholm',
      streakAnchor: {days: 181, date: yesterday.toISOString().slice(0, 10)},
    }},
    {upsert: true, returnDocument: 'after'},
  );
  const userId = user._id.toString();
  if (user.imports?.discord) {
    console.info('This account has a personal Discord import. Skipping all fake demo data.');
    process.exitCode = 0;
  } else {
  if (!await db.collection('weights').countDocuments({'metadata.userId': userId})) {
    const last = 156;
    const wave = week => 1.6 * Math.sin(week * .19) + .7 * Math.sin(week * .61) + .35 * Math.cos(week * 1.17);
    const measurements = Array.from({length: 157}, (_, week) => ({
      timestamp: new Date(yesterday.getTime() - (last - week) * 7 * 86400000),
      weight: Number((106.2 + (82.7 - 106.2) * week / last + wave(week) - wave(0) - (wave(last) - wave(0)) * week / last).toFixed(1)),
      metadata: {userId, seed: 'workout-demo-v1'},
    }));
    await db.collection('weights').insertMany(measurements);
  }
  if (!await db.collection('workouts').countDocuments({userId, seed: 'workout-demo-v1'})) {
    const workouts = [];
    for (let day = 0; day < 84; day++) {
      const startedAt = new Date(yesterday.getTime() - day * 86400000);
      const base = {userId, startedAt, status: 'completed', notes: '', seed: 'workout-demo-v1', createdAt: now, updatedAt: now};
      if (day % 3 === 0) {
        const increase = Math.floor((83 - day) / 14) * 2.5;
        workouts.push({...base, type: 'strength', title: 'Full body', exercises: [
          {name: 'Barbell row', notes: '', sets: [10, 8, 8].map(reps => ({weight: 35 + increase, reps, completed: true}))},
          {name: 'Squat', notes: '', sets: [8, 8, 8].map(reps => ({weight: 65 + increase, reps, completed: true}))},
          {name: 'Deadlift', notes: '', sets: [5, 5, 5].map(reps => ({weight: 85 + increase, reps, completed: true}))},
        ]});
      }
      const activity = ['running', 'walking', 'bike'][day % 3];
      workouts.push({...base, type: 'cardio', title: {running: 'Morning run', walking: 'Evening walk', bike: 'Training bike'}[activity],
        activity, durationSeconds: {running: 1800, walking: 2700, bike: 1500}[activity], distanceKm: {running: 5, walking: 3.8, bike: 10}[activity]});
    }
    await db.collection('workouts').insertMany(workouts);
  }
  console.info('Demo data ready. Login: test / test. Three years of weights, 12 weeks of workouts, and a 181-day imported streak.');
  console.info('Seed is repeatable and leaves existing users, settings, and measurements intact.');
  }
} finally {await client.close();}
