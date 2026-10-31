import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateStreak, workoutSchema, localDate} from '../src/domain.js';

const session = (startedAt, status = 'completed') => ({startedAt, status});
const settings = {timezone: 'Europe/Stockholm'};
test('strength and walking on the same day count once, and drafts do not count', () => {
  const result = calculateStreak([
    session('2026-10-29T09:00:00Z'), session('2026-10-30T08:00:00Z'),
    session('2026-10-30T16:00:00Z'), session('2026-10-31T08:00:00Z', 'draft'),
  ], settings, new Date('2026-10-31T12:00:00Z'));
  assert.equal(result.current, 2);
  assert.equal(result.activeDays, 2);
  assert.equal(result.todayLogged, false);
});
test('imported 181-day streak continues exactly once per new date', () => {
  const result = calculateStreak([session('2026-10-31T08:00:00Z'), session('2026-10-31T16:00:00Z')],
    {...settings, streakAnchor: {days: 181, date: '2026-10-30'}}, new Date('2026-10-31T18:00:00Z'));
  assert.equal(result.current, 182);
  assert.equal(result.longest, 182);
  assert.equal(result.nextMilestone, 200);
});
test('missing a day breaks current streak; backfilling reconnects it', () => {
  const anchor = {...settings, streakAnchor: {days: 181, date: '2026-10-28'}};
  const now = new Date('2026-10-31T12:00:00Z');
  assert.equal(calculateStreak([], anchor, now).current, 0);
  assert.equal(calculateStreak([session('2026-10-30T10:00:00Z')], anchor, now).current, 1);
  assert.equal(calculateStreak([session('2026-10-29T10:00:00Z'), session('2026-10-30T10:00:00Z')], anchor, now).current, 183);
});
test('Stockholm calendar days handle midnight and daylight saving', () => {
  assert.equal(localDate('2026-10-24T23:30:00Z', settings.timezone), '2026-10-25');
  const result = calculateStreak([session('2026-10-24T10:00:00Z'), session('2026-10-25T10:00:00Z'), session('2026-10-26T10:00:00Z')], settings, new Date('2026-10-26T12:00:00Z'));
  assert.equal(result.current, 3);
});
test('deleting one of two sessions leaves its day counted; deleting both removes it', () => {
  const now = new Date('2026-10-31T12:00:00Z');
  const sessions = [session('2026-10-29T09:00:00Z'), session('2026-10-30T08:00:00Z'), session('2026-10-30T10:00:00Z')];
  assert.equal(calculateStreak(sessions.slice(0, 2), settings, now).current, 2);
  assert.equal(calculateStreak(sessions.slice(0, 1), settings, now).current, 0);
});
test('walking with duration only is valid; unfinished strength cannot be completed', () => {
  const common = {title: 'Test', startedAt: '2026-01-01T09:00:00Z', status: 'completed'};
  assert.equal(workoutSchema.parse({...common, type: 'cardio', activity: 'walking', durationSeconds: 1200}).distanceKm, undefined);
  assert.throws(() => workoutSchema.parse({...common, type: 'strength', exercises: [{name: 'Squat', sets: [{weight: 80, reps: 8, completed: false}]}]}));
});
