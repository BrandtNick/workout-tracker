import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseDiscordLog, parseExerciseLine, noonInStockholm} from '../scripts/discord-parser.js';
import {calculateStreak, historicalWorkoutSchema, localDate, workoutSchema} from '../src/domain.js';

test('sets and varying reps are parsed without inventing loads', () => {
  const row = parseExerciseLine('5x10,12,12,12,10 stångrodd 26kg');
  assert.equal(row.name, 'Barbell row');
  assert.deepEqual(row.sets.map(s => s.reps), [10, 12, 12, 12, 10]);
  assert.ok(row.sets.every(s => s.weight === 26 && s.completed));
  assert.equal(parseExerciseLine('3x30 ab crunches').sets[0].weight, null);
  assert.equal(parseExerciseLine('rehab 3x15x1'), null);
  assert.equal(parseExerciseLine('hk, hk slag, tvist, uc 3kg 3x90'), null);
  assert.equal(parseExerciseLine('bröstpress 3x10 16kg (?)'), null);
});

test('explicit inline body weights are separate from exercise loads', () => {
  const source = 'Dag 1: 98.6kg cykel 5km\nDag 2:\n3x8 hantelpress 20.5kg\nDag 3:\nvikt 97.2kg\ncykel 3km';
  const parsed = parseDiscordLog(source, {startDate: '2026-01-01'});
  assert.deepEqual(parsed.weights.map(w => w.weight), [98.6, 97.2]);
});

test('distance without duration stays unknown; explicit pace can derive duration', () => {
  const parsed = parseDiscordLog('Dag 1: cykel 3km\nDag 2: löpning 2km 07:16/km\nDag 3: löpning 2km 07:16', {startDate: '2026-01-01'});
  const cardio = parsed.workouts.filter(w => w.type === 'cardio');
  assert.equal(cardio[0].durationSeconds, null);
  assert.equal(cardio[1].durationSeconds, 872);
  assert.equal(cardio[1].import.durationBasis, 'calculated-from-recorded-pace');
  assert.equal(cardio[2].durationSeconds, null, 'ambiguous unlabeled pace is kept in notes');
});

test('conditioning remains separate from lifting and preserves uncertain circuit notation', () => {
  const parsed = parseDiscordLog('Dag 1:\nhk, hk slag, tvist, uc 3kg 3x90\n3x8 squats 25kg\ncykel 3km\nrehab 3x15x1', {startDate: '2026-01-01'});
  const strength = parsed.workouts.find(w => w.type === 'strength');
  const conditioning = parsed.workouts.find(w => w.activity === 'conditioning');
  assert.equal(strength.exercises.length, 1);
  assert.equal(strength.exercises[0].name, 'Squat');
  assert.ok(conditioning.drills.every(drill => drill.sets.length === 0));
  assert.ok(conditioning.drills.some(drill => drill.notes.includes('uc 3kg 3x90')));
  assert.equal(calculateStreak(parsed.workouts, {}, new Date('2026-01-01T18:00:00Z')).current, 1);
});

test('rehab alongside a bike ride remains in its notes, without manufacturing another session', () => {
  const parsed = parseDiscordLog('Dag 1:\ncykel 6km\nrehab 3x22x1', {startDate: '2026-01-01'});
  assert.equal(parsed.workouts.length, 1);
  assert.ok(parsed.workouts[0].notes.includes('rehab 3x22x1'));
});

test('split Discord headers and duplicate copied entries merge safely', () => {
  const source = 'Name — 1/1/26, 10:00 AM\nDag 1:\ncykel 3km';
  const supplement = 'Name —\n1/1/26, 10:00 AM\nDga 1:\ncykel 3km\n(edited)';
  const parsed = parseDiscordLog(source, {startDate: '2026-01-01', supplement});
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.report.mergedCopies.length, 1);
});

test('repeated day number and explicit skip preserve distinct dates and continuity', () => {
  const source = 'Name — 1/1/26, 10:00 AM\nDag 1: cykel 3km\nName — 1/2/26, 10:00 AM\nDag 1: två ggr\ncykel 4km\nName — 1/3/26, 10:00 AM\n1 två ggr så hoppa 2\nDag 3: cykel 5km';
  const parsed = parseDiscordLog(source, {startDate: '2026-01-01'});
  assert.deepEqual(parsed.entries.map(e => e.date), ['2026-01-01', '2026-01-02', '2026-01-03']);
  assert.deepEqual(parsed.report.missingDates, []);
  assert.equal(new Set(parsed.workouts.map(w => w.importKey)).size, parsed.workouts.length);
});

test('Stockholm date-only entries keep their day across daylight saving', () => {
  for (const date of ['2025-03-30', '2025-10-26', '2026-03-29', '2026-10-25']) {
    assert.equal(localDate(noonInStockholm(date), 'Europe/Stockholm'), date);
    assert.equal(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Stockholm', hour: 'numeric', hourCycle: 'h23'}).format(new Date(noonInStockholm(date))), '12');
  }
});

test('missing historical values require trusted import support, not client-supplied metadata', () => {
  const historical = {type: 'cardio', activity: 'bike', title: 'Bike', startedAt: '2026-01-01T10:00:00Z', status: 'completed', durationSeconds: null};
  assert.equal(historicalWorkoutSchema.parse(historical).durationSeconds, null);
  assert.throws(() => workoutSchema.parse({...historical, import: {source: 'discord'}}));
});
