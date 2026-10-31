"""Verify old MongoDB 6 time-series export and import with disposable fixtures.
Never reads or modifies the actual old weight-tracker database.
"""
import json
from pathlib import Path
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
source = 'workout_tracker_legacy_source_check_' + str(time.monotonic_ns())
target = source.replace('_source_', '_target_')


def command(args, data=None, check=True):
    result = subprocess.run(args, cwd=ROOT, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and result.returncode:
        raise RuntimeError(result.stderr.decode())
    return result


def node(code):
    return command(['docker','exec','-i','workout-tracker-api-1','node','--input-type=module'],
        ("import {MongoClient,ObjectId,BSON} from 'mongodb'; import {createHash} from 'node:crypto'; const c=new MongoClient(process.env.MONGO_URL); await c.connect(); const old=c.db(" + json.dumps(source) + "); const target=c.db(" + json.dumps(target) + "); try {" + code + '} finally {await c.close();}').encode()).stdout.decode().strip()


def importer(apply=False, username='athlete'):
    args=['docker','exec','-i','-e','DATABASE_NAME='+target,'-e','WORKOUT_USERNAME='+username,'workout-tracker-api-1','node','scripts/import-legacy-weights.js']
    if apply:
        args.append('--apply')
    return command(args, snapshot)


try:
    node('''
      const a=new ObjectId(), b=new ObjectId(), owner=new ObjectId();
      await old.collection('users').insertMany([{_id:a,username:'old-athlete',password:'NEVER-EXPORT'},{_id:b,username:'other',password:'NEVER-EXPORT'}]);
      await old.createCollection('weights',{timeseries:{timeField:'timestamp',metaField:'metadata'}});
      const owners=[{userId:a.toString()},{userId:a},{user:{_id:a.toString(),password:'NEVER-EXPORT'}},{user:{_id:a}},{user:a},{user:a.toString()}];
      await old.collection('weights').insertMany(owners.map((metadata,i)=>({weight:80.2+i,timestamp:new Date(Date.UTC(2025,0,i+1)),metadata})));
      await old.collection('weights').insertOne({weight:99,timestamp:new Date('2025-01-07'),metadata:{userId:b.toString()}});
      await target.collection('users').insertOne({_id:owner,username:'athlete',password:'target-password-hash'});
      await target.collection('weights').insertMany([{weight:80.2,timestamp:new Date('2025-01-01'),metadata:{userId:owner.toString()}},{weight:97,timestamp:new Date('2025-01-09'),metadata:{userId:owner.toString()}}]);
      await target.collection('workouts').insertOne({title:'Keep my workouts'});
      await target.collection('templates').insertOne({name:'Keep my templates'});
    ''')
    digest = "console.log(createHash('sha256').update(BSON.EJSON.stringify({users:await old.collection('users').find({}).sort({_id:1}).toArray(),weights:await old.collection('weights').find({}).sort({_id:1}).toArray()})).digest('hex'));"
    before = node(digest)
    exporter = (ROOT/'api/scripts/export-legacy-weights.mongosh.js').read_text()
    ambiguous = command(['docker','exec','workout-tracker-mongodb-1','mongosh',source,'--quiet','--eval',exporter],check=False)
    assert ambiguous.returncode, 'Ambiguous source account was selected automatically'
    snapshot = command(['docker','exec','-e','WEIGHT_TRACKER_USERNAME=old-athlete','workout-tracker-mongodb-1','mongosh',source,'--quiet','--eval',exporter]).stdout
    assert b'NEVER-EXPORT' not in snapshot
    assert len(json.loads(snapshot)['weights'])==6
    preview=json.loads(importer().stdout)
    assert preview['inserted']==5 and preview['duplicates']==1 and not preview['applied']
    assert node("console.log(await target.collection('weights').countDocuments({}));")=='2'
    applied=json.loads(importer(True).stdout)
    assert applied['inserted']==5 and applied['duplicates']==1
    assert node("console.log(await target.collection('weights').countDocuments({}));")=='7'
    repeated=json.loads(importer(True).stdout)
    assert repeated['alreadyImported']==6 and repeated['inserted']==0
    node("await target.collection('weights').updateOne({timestamp:new Date('2025-01-02')},{$set:{weight:79}});")
    assert json.loads(importer(True).stdout)['alreadyImported']==6
    assert node("console.log((await target.collection('weights').findOne({timestamp:new Date('2025-01-02')})).weight);")=='79'
    assert node("console.log(await target.collection('workouts').countDocuments({}),await target.collection('templates').countDocuments({}));")=='1 1'
    assert node(digest)==before, 'Legacy source changed'
    node("await target.collection('users').insertOne({username:'other-target'});")
    rejected=command(['docker','exec','-i','-e','DATABASE_NAME='+target,'workout-tracker-api-1','node','scripts/import-legacy-weights.js','--apply'],snapshot,check=False)
    assert rejected.returncode and b'Choose the Workout Tracker account' in rejected.stderr
    print('MongoDB 6 time-series and all legacy owner formats import correctly. Dates/values preserved; exact duplicates and repeat imports skipped; later corrections retained. Other accounts, workouts, templates and old database remain unchanged. Passwords excluded.')
finally:
    node('await old.dropDatabase(); await target.dropDatabase();')
