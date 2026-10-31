// Run in the OLD MongoDB container. Read-only; no users or passwords exported.
const users = db.getCollection('users').find({}, {_id: 1, username: 1}).toArray();
const selected = process.env.WEIGHT_TRACKER_USERNAME
  ? users.find(user => user.username === process.env.WEIGHT_TRACKER_USERNAME)
  : users.length === 1 ? users[0] : null;
if (!selected) throw new Error('Choose the old account using WEIGHT_TRACKER_USERNAME. Available accounts: ' + users.map(user => JSON.stringify(user.username)).join(', '));
const owner = String(selected._id);
const ids = [owner];
if (ObjectId.isValid(owner)) ids.push(new ObjectId(owner));
const weights = db.getCollection('weights').find({$or: [
  {'metadata.userId': {$in: ids}}, {'metadata.user': {$in: ids}}, {'metadata.user._id': {$in: ids}},
]}).sort({timestamp: 1, _id: 1}).toArray().map(row => {
  const metadata = row.metadata || {};
  const legacy = metadata.user?._id ?? (typeof metadata.user === 'string' || metadata.user?._bsontype === 'ObjectId' ? metadata.user : undefined);
  const owners = [metadata.userId, legacy].filter(value => value !== undefined && value !== null).map(String);
  if (owners.some(value => value !== owner)) throw new Error('Conflicting measurement ownership; export stopped.');
  return {id: String(row._id), timestamp: row.timestamp, weight: row.weight};
});
print(EJSON.stringify({format: 'weight-tracker-weights-v1', database: db.getName(), user: {id: owner, username: selected.username}, weights}, {relaxed: false}));
