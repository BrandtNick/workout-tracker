"""Exercise deployment decisions with a fake Docker CLI; never deploys services."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
directory = Path(tempfile.mkdtemp(prefix='.production-deploy-test-', dir=ROOT / 'checks'))
fake = directory / 'docker'
fake.write_text('''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args=sys.argv[1:]
state_file=Path(os.environ['FAKE_STATE'])
state=json.loads(state_file.read_text())
with open(os.environ['FAKE_LOG'],'a') as log: log.write(json.dumps(args)+'\\n')
if args[:2]==['network','inspect']:
    sys.exit(0 if state.get('network',True) else 1)
if args[0]=='ps':
    if any('name=^/' in arg for arg in args):
        if state.get('legacy_weights'): print('old-mongodb')
    elif state.get('proxy',True): print('existing-proxy')
elif args[0]=='inspect':
    print(state.get('proxy_image','nginxproxy/nginx-proxy:1.11-alpine') if 'Config.Image' in args[2] else state.get('proxy_role','true'))
elif args[0]=='compose':
    if 'ps' in args:
        source=args[args.index('-f')+1].endswith('docker-compose.yml')
        if (source and state.get('source')) or (not source and state.get('production_running')): print('api-container')
    elif 'run' in args:
        if 'scripts/import-legacy-weights.js' in args:
            sys.stdin.read(); state['legacy_imported']=True; print('{"inserted":12}')
        elif 'status' in args: print(state['database'])
        elif 'restore' in args:
            sys.stdin.read(); state['database']='needs-password'
            if state.get('fail_restore'):
                state['database']='ready'; state_file.write_text(json.dumps(state)); sys.exit(1)
        elif 'account.js' in ' '.join(args):
            assert len(sys.stdin.read().strip()) >= 12
            state['database']='ready'
        elif 'export' in args:
            if state.get('fail_backup'): sys.exit(1)
            print('fixture-private-backup')
    elif 'up' in args and 'mongodb' not in args: state['production_running']=True
elif args[0]=='exec':
    print('{"format":"weight-tracker-weights-v1","weights":[]}')
state_file.write_text(json.dumps(state))
''')
fake.chmod(0o700)


def scenario(name, state, args=(), expected=0):
    folder = directory / name
    folder.mkdir()
    state_file = folder / 'state.json'
    state_file.write_text(json.dumps(state))
    log_file = folder / 'calls.jsonl'
    password_file = folder / 'password'
    password_file.write_text('long-private-fixture-password\n')
    password_file.chmod(0o600)
    env_file = folder / '.env.production'
    env = {**os.environ, 'PATH': str(directory) + os.pathsep + os.environ['PATH'],
        'WORKOUT_ENV_FILE': str(env_file), 'WORKOUT_BACKUP_DIR': str(folder / 'backups'),
        'WORKOUT_PASSWORD_FILE': str(password_file), 'WORKOUT_USERNAME': 'athlete',
        'WORKOUT_DOMAIN': 'workouts.example.test', 'LETSENCRYPT_EMAIL': 'admin@example.test',
        'FAKE_STATE': str(state_file), 'FAKE_LOG': str(log_file)}
    result = subprocess.run(['bash', 'deploy.sh', '--no-build', *args], cwd=ROOT, env=env, input=b'', stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert result.returncode == expected, (name, result.stdout.decode(), result.stderr.decode())
    calls = [json.loads(line) for line in log_file.read_text().splitlines()]
    return folder, calls, result


try:
    folder, calls, result = scenario('local-first-deploy', {'database':'empty','source':True,'proxy_image':'jwilder/nginx-proxy','proxy_role':'<no value>'})
    assert any('restore' in call for call in calls)
    assert any('scripts/account.js' in call for call in calls)
    assert not any('--profile' in call for call in calls), 'Existing proxy was replaced'
    assert (folder / '.env.production').stat().st_mode & 0o777 == 0o600
    secret = next(line for line in (folder / '.env.production').read_text().splitlines() if line.startswith('SESSION_SECRET='))
    assert len(secret.split('=',1)[1]) == 64
    assert 'replace-with' not in secret
    assert list((folder/'backups').glob('*.ejson'))
    print('First deployment creates private config, copies local data, sets credentials and reuses the proxy.')
    folder, calls, result = scenario('old-server-weights', {'database':'empty','source':True,'legacy_weights':True})
    assert (folder/'.env.production.legacy-weights-imported').exists()
    assert any('scripts/import-legacy-weights.js' in call for call in calls)
    old_calls=[call for call in calls if 'mongodb' in call and 'exec' in call]
    assert old_calls and all('mongosh' in call for call in old_calls)
    print('Existing server weights are copied through read-only mongosh export and mapped into the new account.')

    folder, calls, result = scenario('update', {'database':'ready','production_running':True})
    assert any('export' in call for call in calls)
    assert not any('restore' in call or 'scripts/account.js' in call for call in calls)
    old = (folder/'.env.production').read_text()
    # Run again against the same config: secrets and account credentials must stay stable.
    state_file = folder/'state.json'
    env = {**os.environ,'PATH':str(directory)+os.pathsep+os.environ['PATH'],'WORKOUT_ENV_FILE':str(folder/'.env.production'),
        'WORKOUT_BACKUP_DIR':str(folder/'second-backup'),'FAKE_STATE':str(state_file),'FAKE_LOG':str(folder/'calls.jsonl')}
    assert subprocess.run(['bash','deploy.sh','--no-build'],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE).returncode==0
    assert (folder/'.env.production').read_text()==old
    print('Updates back up first, never reimport data or reset accounts, and preserve the session secret.')

    folder, calls, result = scenario('fresh-host', {'database':'empty','proxy':False,'network':False}, ['--fresh'])
    assert any(call[:2]==['network','create'] for call in calls)
    assert any('--profile' in call and 'edge' in call for call in calls)
    assert not any('restore' in call for call in calls)
    folder, calls, result = scenario('missing-history', {'database':'empty'}, expected=1)
    assert b'existing history is not on this server' in result.stderr
    assert not any('scripts/account.js' in call for call in calls)
    assert not any('up' in call and 'mongodb' not in call for call in calls)
    print('Fresh hosts start the included proxy; missing history stops before an empty journal can be published.')

    backup = directory/'import.ejson'
    backup.write_text('fixture-private-backup')
    folder, calls, result = scenario('remote-import', {'database':'empty'}, ['--import',str(backup)])
    assert any('restore' in call for call in calls)
    folder, calls, result = scenario('existing-data', {'database':'ready'}, ['--import',str(backup)], expected=1)
    assert not any('restore' in call for call in calls)
    folder, calls, result = scenario('partial-restore', {'database':'partial'}, expected=1)
    assert not any('restore' in call or 'scripts/account.js' in call for call in calls)
    folder, calls, result = scenario('interrupted-restore', {'database':'empty','fail_restore':True}, ['--import',str(backup)], expected=1)
    assert (folder/'.env.production.restore-pending').exists()
    env = {**os.environ,'PATH':str(directory)+os.pathsep+os.environ['PATH'],'WORKOUT_ENV_FILE':str(folder/'.env.production'),
        'FAKE_STATE':str(folder/'state.json'),'FAKE_LOG':str(folder/'calls.jsonl')}
    retry = subprocess.run(['bash','deploy.sh','--no-build'],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    assert retry.returncode and b'previous restore did not finish' in retry.stderr
    folder, calls, result = scenario('backup-fails', {'database':'ready','production_running':True,'fail_backup':True}, expected=1)
    assert any('start' in call and 'api' in call for call in calls), 'Failed backup left the API stopped'
    assert not any('up' in call and 'mongodb' not in call for call in calls)
    print('Remote import works once; populated/partial databases are preserved, and failed backups abort updates and restart the API.')
finally:
    shutil.rmtree(directory)
