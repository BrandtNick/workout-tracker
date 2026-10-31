import {z} from 'zod';

export const DEFAULT_EXERCISES = [
  'Barbell row', 'Deadlift', 'Squat', 'Bench press', 'Overhead press',
  'Dumbbell row', 'Dumbbell press', 'Lat pulldown', 'Pull-up', 'Push-up',
  'Leg press', 'Romanian deadlift', 'Biceps curl', 'Triceps extension', 'Lunge',
];

export const credentialsSchema = z.object({
  username: z.string().trim().min(2).max(32).regex(/^[\w.-]+$/, 'Use letters, numbers, dots, hyphens or underscores'),
  password: z.string().min(4).max(72),
});

const setSchema = z.object({
  weight: z.number().finite().min(0).max(1500).nullable(),
  reps: z.number().int().min(1).max(10000),
  completed: z.boolean().default(false),
});

const common = {
  title: z.string().trim().min(1).max(100),
  startedAt: z.iso.datetime({offset: true}),
  status: z.enum(['draft', 'completed']),
  notes: z.string().max(2000).default(''),
};

const makeWorkoutSchema = (historical = false) => z.discriminatedUnion('type', [
  z.object({
    ...common,
    type: z.literal('strength'),
    exercises: z.array(z.object({
      name: z.string().trim().min(1).max(80),
      notes: z.string().max(1000).default(''),
      sets: z.array(historical ? setSchema.extend({weight: setSchema.shape.weight.nullable()}) : setSchema).min(historical ? 0 : 1).max(100),
    })).min(historical ? 0 : 1).max(50),
  }),
  z.object({
    ...common,
    type: z.literal('cardio'),
    activity: z.enum(['walking', 'running', 'bike', 'conditioning']),
    durationSeconds: z.number().int().min(0).max(604800).nullable(),
    drills: z.array(z.object({
      name: z.string().trim().min(1).max(80), notes: z.string().max(1000).default(''),
      sets: z.array(setSchema.extend({weight: setSchema.shape.weight.nullable()})).max(100),
    })).max(50).optional(),
    distanceKm: z.number().finite().positive().max(10000).optional(),
  }),
]).superRefine((workout, ctx) => {
  if (workout.status !== 'completed') return;
  if (new Date(workout.startedAt).getTime() > Date.now()) {
    ctx.addIssue({code: 'custom', path: ['startedAt'], message: 'Completed workouts cannot be in the future'});
  }
  if (!historical && workout.type === 'strength' && !workout.exercises.some(e => e.sets.some(s => s.completed))) {
    ctx.addIssue({code: 'custom', path: ['exercises'], message: 'Complete at least one set to finish your workout'});
  }
  if (!historical && workout.type === 'strength' && workout.exercises.some(e => e.sets.some(s => s.completed && s.weight === null))) {
    ctx.addIssue({code: 'custom', path: ['exercises'], message: 'Enter a load for completed sets (use 0 kg for bodyweight exercises)'});
  }
  if (workout.type === 'cardio' && (workout.durationSeconds === 0 || (!historical && workout.durationSeconds === null))
    && !workout.distanceKm && !(workout.activity === 'conditioning' && (workout.notes.trim() || workout.drills?.length))) {
    ctx.addIssue({code: 'custom', path: ['durationSeconds'], message: 'Record a duration or distance to finish your workout'});
  }
});

export const workoutSchema = makeWorkoutSchema();
// Only the importer and edits to an already imported record use this schema.
// Clients cannot grant themselves this exception by posting import metadata.
export const historicalWorkoutSchema = makeWorkoutSchema(true);

export const settingsSchema = z.object({
  timezone: z.string().refine(value => {
    try { new Intl.DateTimeFormat('en', {timeZone: value}); return true; }
    catch { return false; }
  }, 'Choose a valid timezone'),
  streakAnchor: z.object({
    days: z.number().int().min(1).max(50000),
    date: z.iso.date(),
  }).nullable(),
});

export const localDate = (value, timezone) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value));
  const part = key => parts.find(p => p.type === key).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const dayNumber = date => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
const dayString = day => new Date(day * 86400000).toISOString().slice(0, 10);

// Merge completed dates with an optional imported streak interval. Calendar-day
// arithmetic is deliberate: elapsed hours would break across DST transitions.
export const calculateStreak = (workouts, settings = {}, now = new Date()) => {
  const timezone = settings.timezone || 'Europe/Stockholm';
  const today = localDate(now, timezone);
  const todayNumber = dayNumber(today);
  const completed = workouts.filter(w => w.status === 'completed' && new Date(w.startedAt) <= now);
  const sessionDates = new Set(completed.map(w => localDate(w.startedAt, timezone)));
  const intervals = [...sessionDates].map(date => [dayNumber(date), dayNumber(date)]);
  const anchor = settings.streakAnchor;
  let anchorStart;
  let anchorEnd;
  if (anchor && anchor.date <= today) {
    anchorEnd = dayNumber(anchor.date);
    anchorStart = anchorEnd - anchor.days + 1;
    intervals.push([anchorStart, anchorEnd]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval[0] <= previous[1] + 1) previous[1] = Math.max(previous[1], interval[1]);
    else merged.push([...interval]);
  }
  const last = merged.at(-1);
  const current = last && last[1] >= todayNumber - 1 ? last[1] - last[0] + 1 : 0;
  const longest = merged.reduce((best, [start, end]) => Math.max(best, end - start + 1), 0);
  const calendar = Array.from({length: 35}, (_, index) => {
    const day = todayNumber - 34 + index;
    const date = dayString(day);
    const logged = sessionDates.has(date);
    return {date, logged, imported: !logged && anchorStart !== undefined && day >= anchorStart && day <= anchorEnd};
  });
  return {
    today, timezone, current, longest, todayLogged: sessionDates.has(today),
    calendar, nextMilestone: (Math.floor(current / 100) + 1) * 100,
    completedSessions: completed.length, activeDays: sessionDates.size,
    importedDays: anchor?.days || 0,
  };
};
