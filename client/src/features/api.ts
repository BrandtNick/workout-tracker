export interface Profile {
  _id: string;
  username: string;
  timezone: string;
  streakAnchor: {days: number; date: string} | null;
}
export interface WorkoutSet {weight: number | null; reps: number; completed: boolean}
export interface Exercise {name: string; notes: string; sets: WorkoutSet[]}
interface WorkoutBase {
  _id?: string;
  title: string;
  startedAt: string;
  status: 'draft' | 'completed';
  notes: string;
  updatedAt?: string;
  templateId?: string;
  import?: {source: string; dayNumber: number; rawText: string; sourceHeader: string; dateOnly: boolean; durationBasis?: string};
}
export type Activity = 'walking' | 'running' | 'bike' | 'conditioning';
export type Workout = WorkoutBase & (
  {type: 'strength'; exercises: Exercise[]}
  | {type: 'cardio'; activity: Activity; durationSeconds: number | null; distanceKm?: number; drills?: Exercise[]}
);
export type WorkoutPlan = (
  | {type: 'strength'; exercises: Exercise[]}
  | {type: 'cardio'; activity: Activity; durationSeconds: number | null; distanceKm?: number; drills?: Exercise[]}
) & {title: string; notes: string};
export interface WorkoutTemplate { _id: string; name: string; plan: WorkoutPlan; updatedAt: string }
export interface TemplateSuggestion {name: string; plan: WorkoutPlan}
export interface WorkoutPage {items: Workout[]; total: number; offset: number; limit: number}
export interface Streak {
  today: string; timezone: string; current: number; longest: number;
  todayLogged: boolean; nextMilestone: number;
  calendar: {date: string; logged: boolean; imported: boolean}[];
  completedSessions: number; activeDays: number; importedDays: number;
}
export interface ProgressData {
  totalSessions: number;
  strength: {name: string; bestWeight: number | null; totalSets: number; history: {timestamp: string; weight: number; reps: number}[]}[];
  cardio: Record<Activity, {sessions: number; seconds: number; km: number; missingDuration: number}>;
}
export class ApiError extends Error {
  constructor(message: string, public status: number) {super(message);}
}
export const request = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
  if (method !== 'GET' && !navigator.onLine) throw new ApiError('You’re offline. Reconnect and try saving again.', 0);
  const response = await fetch(`/api/v1${path}`, {
    method, credentials: 'include',
    ...(body !== undefined ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !['/auth', '/users/me'].includes(path)) window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(result.message || 'Unable to complete the request', response.status);
  }
  return result as T;
};
export const activityNames: Record<Activity, string> = {walking: 'Walking', running: 'Running', bike: 'Training bike', conditioning: 'Conditioning'};
export const navigate = (route: string) => {window.location.hash = `#${route}`;};
export const dateInZone = (value: string | Date, timezone: string) => (
  new Intl.DateTimeFormat('sv-SE', {timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(value))
);
export const durationLabel = (seconds: number | null) => {
  if (seconds === null) return 'Duration not recorded';
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes} min`;
};
export const localInputDate = (value: string) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const makeWorkout = (type: 'strength' | 'cardio', activity: Activity = 'running'): Workout => ({
  title: type === 'strength' ? 'Strength workout' : activityNames[activity],
  startedAt: new Date().toISOString(), status: 'draft', notes: '',
  ...(type === 'strength' ? {type, exercises: []} : {type, activity, durationSeconds: 0}),
});
