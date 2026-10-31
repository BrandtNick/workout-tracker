import {z} from 'zod';

const plannedSet = z.object({
  weight: z.number().finite().min(0).max(1500).nullable(),
  reps: z.number().int().min(1).max(10000),
}).transform(set => ({...set, completed: false}));
const plannedExercise = z.object({
  name: z.string().trim().min(1).max(80), notes: z.string().max(1000).default(''),
  sets: z.array(plannedSet).min(1).max(100),
});
const common = {title: z.string().trim().min(1).max(100), notes: z.string().max(2000).default('')};

export const templateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  plan: z.discriminatedUnion('type', [
    z.object({...common, type: z.literal('strength'), exercises: z.array(plannedExercise).min(1).max(50)}),
    z.object({
      ...common, type: z.literal('cardio'), activity: z.enum(['walking', 'running', 'bike', 'conditioning']),
      durationSeconds: z.number().int().min(0).max(604800).nullable(),
      distanceKm: z.number().finite().positive().max(10000).optional(),
      drills: z.array(plannedExercise.extend({sets: z.array(plannedSet).max(100)})).max(50).optional(),
    }),
  ]),
}).transform(({name, plan}) => ({name, plan: {...plan, title: name}}));

// Explicit selection avoids carrying IDs, dates, import metadata or completion
// state into reusable routines. Unknown historical values stay unknown.
export const planFromWorkout = workout => {
  const imported = workout.import?.source === 'discord';
  const title = workout.title.replace(/\s*·\s*Day\s+\d+.*$/i, '').trim() || 'My routine';
  const cleanExercise = exercise => ({
    name: exercise.name, notes: imported ? '' : exercise.notes || '',
    sets: exercise.sets.map(({weight, reps}) => ({weight, reps, completed: false})),
  });
  const notes = imported ? '' : workout.notes || '';
  if (workout.type === 'strength') return {title, type: 'strength', notes, exercises: workout.exercises.map(cleanExercise)};
  const drillNotes = (workout.drills || []).map(drill => drill.notes || drill.name).join('\n');
  return {
    title, type: 'cardio', activity: workout.activity,
    notes: imported && workout.activity === 'conditioning' ? drillNotes : notes,
    durationSeconds: workout.durationSeconds,
    ...(workout.distanceKm !== undefined ? {distanceKm: workout.distanceKm} : {}),
    // Imported circuits use editable instructions rather than guessed reps or
    // multiple stale copies of the same circuit in notes and drill fields.
    ...(!imported && workout.drills?.length ? {drills: workout.drills.map(cleanExercise)} : {}),
  };
};

export const workoutFromTemplate = (template, now = new Date()) => {
  const {plan} = templateSchema.parse(template);
  return {...plan, status: 'draft', startedAt: now, templateId: template._id.toString()};
};
