import {createHash} from 'node:crypto';
import {z} from 'zod';

const schema = z.object({
  format: z.literal('weight-tracker-weights-v1'), database: z.string().min(1).max(100),
  user: z.object({id: z.string().min(1).max(200), username: z.string().min(1).max(100)}),
  weights: z.array(z.object({id: z.string().min(1).max(200), timestamp: z.date().refine(date => Number.isFinite(date.getTime())), weight: z.number().finite().positive().max(1000)})),
});
export const importLegacyWeights = async (db, input, {username, apply = false} = {}) => {
  const snapshot = schema.parse(input);
  const users = await db.collection('users').find({}, {projection: {_id: 1, username: 1}}).toArray();
  const target = username ? users.find(user => user.username === username.toLowerCase()) : users.length === 1 ? users[0] : null;
  if (!target) throw new Error('Choose the Workout Tracker account using WORKOUT_USERNAME. Available accounts: ' + users.map(user => user.username).join(', '));
  const owner = target._id.toString();
  const weights = db.collection('weights');
  const planned = snapshot.weights.map(row => ({...row, key: createHash('sha256').update(JSON.stringify([snapshot.database, snapshot.user.id, row.id])).digest('hex')}));
  if (new Set(planned.map(row => row.key)).size !== planned.length) throw new Error('Duplicate source measurement IDs');
  if (apply) await weights.createIndex({'metadata.userId': 1, legacyWeightSources: 1}, {unique: true, partialFilterExpression: {legacyWeightSources: {$exists: true}}, name: 'legacy_weight_identity'});
  const result = {sourceUsername: snapshot.user.username, targetUsername: target.username, measurements: planned.length, inserted: 0, duplicates: 0, alreadyImported: 0, applied: apply};
  for (const row of planned) {
    const identity = {'metadata.userId': owner, legacyWeightSources: row.key};
    if (await weights.findOne(identity, {projection: {_id: 1}})) {result.alreadyImported++; continue;}
    const duplicate = await weights.findOne({'metadata.userId': owner, weight: row.weight, timestamp: row.timestamp}, {projection: {_id: 1}});
    if (duplicate) {
      if (apply) await weights.updateOne({_id: duplicate._id}, {$addToSet: {legacyWeightSources: row.key}});
      result.duplicates++; continue;
    }
    if (apply) await weights.updateOne(identity, {$setOnInsert: {weight: row.weight, timestamp: row.timestamp, metadata: {userId: owner}, legacyWeightSources: [row.key]}}, {upsert: true});
    result.inserted++;
  }
  return result;
};
