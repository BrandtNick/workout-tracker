// Fastify sessions require atomic generation checks so an old in-flight request
// cannot recreate a logged-out session or overwrite a regenerated one.
export const createMongoSessionStore = async db => {
  const sessions = db.collection('sessions');
  await sessions.createIndex({expires: 1}, {expireAfterSeconds: 0});
  const missing = () => Object.assign(new Error('The session does not exist or has changed'), {code: 'ENOENT'});
  const record = (id, session) => {
    const data = JSON.parse(JSON.stringify(session));
    return {session: data, generation: data.__fastifySessionMetadata?.generation ?? id,
      expires: new Date(data.cookie?.expires || Date.now() + 30 * 86400000)};
  };
  return {
    set(id, session, callback) {
      sessions.replaceOne({_id: id}, record(id, session), {upsert: true}).then(() => callback(), callback);
    },
    get(id, callback) {
      sessions.findOne({_id: id, expires: {$gt: new Date()}}).then(document => {
        if (!document) return callback(null, null);
        try {callback(null, typeof document.session === 'string' ? JSON.parse(document.session) : document.session);}
        catch (error) {callback(error);}
      }, callback);
    },
    compareAndSet(id, expectedGeneration, session, callback) {
      const generations = [{generation: expectedGeneration}];
      // Legacy connect-mongo records had no generation field or metadata.
      if (id === expectedGeneration) generations.push({generation: {$exists: false}});
      sessions.updateOne({_id: id, expires: {$gt: new Date()}, $or: generations}, {$set: record(id, session)})
        .then(result => callback(result.matchedCount ? null : missing()), callback);
    },
    destroy(id, callback) {
      sessions.deleteOne({_id: id}).then(() => callback(), callback);
    },
  };
};
