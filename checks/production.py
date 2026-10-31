"""Build first, then smoke-test production images in an isolated Docker project.

Copies app data into a disposable MongoDB 8 volume, rotates only that copy's
demo credentials, tests Nginx/API/session persistence, then removes the test
containers/volume. Never starts the public proxy or changes source records.
"""
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'workout-tracker-production-check'
FILE = ROOT / 'checks/.production-compose.json'


def run(args, *, data=None, check=True):
    result = subprocess.run(args, cwd=ROOT, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and result.returncode:
        if args[:2] == ['docker', 'compose'] and 'up' in args:
            logs = subprocess.run(args[:args.index('up')] + ['logs', '--tail=50', 'api', 'client'], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            print(logs.stdout.decode(), flush=True)
        raise RuntimeError(' '.join(args[:5]) + '\n' + result.stderr.decode())
    return result


environment = {**os.environ, 'SESSION_SECRET': secrets.token_hex(32)}
config = subprocess.run(['docker', 'compose', '-f', 'docker-compose-prod.yml', 'config', '--format', 'json'], cwd=ROOT, env=environment, check=True, stdout=subprocess.PIPE)
config = json.loads(config.stdout)
config['name'] = PROJECT
config['services'] = {name: config['services'][name] for name in ('client', 'api', 'mongodb')}
for service in config['services'].values():
    service.pop('build', None)
    service['restart'] = 'no'
config['services']['client']['ports'] = [{'target': 80, 'published': '0', 'host_ip': '127.0.0.1', 'protocol': 'tcp'}]
for key in ('VIRTUAL_HOST', 'LETSENCRYPT_HOST', 'ACME_HOST'):
    config['services']['client']['environment'].pop(key, None)
config['networks'] = {'backend': {'internal': True}, 'proxy': {}}
config['volumes'] = {'dbdata': {}}
for service in config['services'].values():
    if 'volumes' in service:
        for volume in service['volumes']:
            if volume['type'] == 'volume':
                volume['source'] = 'dbdata'
FILE.write_text(json.dumps(config))
FILE.chmod(0o600)
compose = ['docker', 'compose', '-p', PROJECT, '-f', str(FILE)]
started = False
backup_directory = ROOT / 'checks' / ('.production-backups-' + secrets.token_hex(6))

try:
    source = run(['docker', 'exec', 'workout-tracker-api-1', 'node', 'scripts/data.js', 'export']).stdout
    original = json.loads(source)
    started = True
    run(compose + ['up', '-d', '--wait', 'mongodb'])
    result = run(compose + ['run', '--rm', '--no-deps', '-T', 'api', 'node', 'scripts/data.js', 'restore'], data=source)
    print(result.stderr.decode().strip())
    assert run(compose + ['run', '--rm', '--no-deps', '-T', 'api', 'node', 'scripts/data.js', 'status']).stdout.strip() == b'needs-password'
    rejected = run(compose + ['run', '--rm', '--no-deps', '-T', 'api', 'node', 'src/index.js'], check=False)
    assert rejected.returncode and b'Change the imported test account password' in rejected.stderr, 'Production accepted demo credentials'
    password = secrets.token_urlsafe(24)
    run(compose + ['run', '--rm', '--no-deps', '-T', 'api', 'node', 'scripts/account.js', '--username', 'test', '--rename', 'production-check-owner'], data=(password + '\n').encode())
    assert run(compose + ['run', '--rm', '--no-deps', '-T', 'api', 'node', 'scripts/data.js', 'status']).stdout.strip() == b'ready'
    run(compose + ['up', '-d', '--no-build', '--wait', 'api', 'client'])
    endpoint = run(compose + ['port', 'client', '80']).stdout.decode().strip()
    host, port = endpoint.rsplit(':', 1)

    def request(path, method='GET', body=None, cookie=None):
        connection = http.client.HTTPConnection(host, int(port), timeout=10)
        headers = {'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.10'}
        if body is not None:
            headers['Content-Type'] = 'application/json'
        if cookie:
            headers['Cookie'] = cookie
        connection.request(method, path, body=None if body is None else json.dumps(body), headers=headers)
        response = connection.getresponse()
        data = response.read()
        result = (response.status, dict(response.getheaders()), data)
        connection.close()
        return result

    for path in ('/', '/sw.js', '/manifest.json', '/icon-512.png', '/offline.html', '/health'):
        assert request(path)[0] == 200, path
    assert request('/sw.js')[1]['Cache-Control'] == 'no-cache'
    assert 'javascript' in request('/sw.js')[1]['Content-Type']
    assert 'manifest+json' in request('/manifest.json')[1]['Content-Type']
    assert json.loads(request('/api/v1/auth/options')[2]) == {'registrationEnabled': False}
    assert request('/api/v1/users', 'POST', {'username': 'visitor', 'password': 'password'})[0] == 403
    assert request('/api/v1/workouts')[0] == 401
    assert request('/api/v1/does-not-exist')[0] == 404
    assert request('/assets/does-not-exist.js')[0] == 404
    html = request('/')[2].decode()
    import re
    asset = re.search(r'src="(/assets/[^\"]+\.js)"', html).group(1)
    assert 'immutable' in request(asset)[1]['Cache-Control']
    status, headers, _ = request('/api/v1/auth', 'POST', {'username': 'production-check-owner', 'password': password})
    assert status == 200
    cookie = headers['set-cookie']
    assert all(flag in cookie for flag in ('Secure', 'HttpOnly', 'SameSite=Lax'))
    cookie = cookie.split(';')[0]
    assert request('/api/v1/users/me', cookie=cookie)[0] == 200
    assert request('/api/v1/users/me', cookie=cookie)[1]['Cache-Control'] == 'no-store'
    for path, expected in (('/workouts?limit=1', len(original['data']['workouts'])), ('/weights', len(original['data']['weights'])), ('/templates', len(original['data']['templates']))):
        payload = json.loads(request('/api/v1' + path, cookie=cookie)[2])
        assert (payload['total'] if isinstance(payload, dict) else len(payload)) == expected
    backup_result = subprocess.run(['sh', 'scripts/backup.sh'], cwd=ROOT,
        env={**os.environ, 'WORKOUT_ENV_FILE': str(ROOT / '.env.production.example'), 'WORKOUT_COMPOSE_FILE': str(FILE), 'WORKOUT_BACKUP_DIR': str(backup_directory)},
        stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert backup_result.returncode == 0, backup_result.stderr.decode()
    archives = list(backup_directory.glob('*.ejson'))
    assert len(archives) == 1
    assert archives[0].stat().st_mode & 0o777 == 0o600
    saved = json.loads(archives[0].read_text())
    for name in ('workouts', 'weights', 'templates'):
        assert saved['data'][name] == original['data'][name], 'Backup changed ' + name
    for _ in range(100):
        try:
            if request('/api/v1/users/me', cookie=cookie)[0] == 200:
                break
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(0.1)
    else:
        raise AssertionError('Session did not survive API restart')
    assert json.loads(run(['docker', 'exec', 'workout-tracker-api-1', 'node', 'scripts/data.js', 'export']).stdout)['checksum'] == original['checksum'], 'Source app data changed'
    print('Production images healthy; Nginx headers/routing, secure login, private registration, MongoDB 6→8 transfer, private backups and sessions across backup/restart verified. Original data unchanged.')
finally:
    if started:
        result = run(compose + ['down', '--volumes', '--remove-orphans'], check=False)
        if result.returncode:
            print('Cleanup failed:', result.stderr.decode())
    FILE.unlink(missing_ok=True)
    if backup_directory.exists():
        shutil.rmtree(backup_directory)
