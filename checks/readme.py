"""Render actual app screenshots with synthetic API fixtures, never account data.
Requires the local client on port 3100, Chrome and Python 3.
"""
import base64
from datetime import datetime, timedelta, timezone
import json
import math
from urllib.parse import urlparse
import time
from chrome import Chrome, ROOT

today = datetime(2026, 10, 31, 12, tzinfo=timezone.utc)
identity = '000000000000000000000001'
draft_id = '000000000000000000000002'


def exercise(name, weight, reps, done=False):
    return {'name': name, 'notes': '', 'sets': [{'weight': weight, 'reps': reps, 'completed': done} for _ in range(3)]}


pull = [exercise('Barbell row', 40, 8), exercise('Hammer curl', 12, 10)]
draft = {'_id': draft_id, 'title': 'Pull day', 'type': 'strength', 'status': 'draft', 'startedAt': today.isoformat(), 'notes': '', 'exercises': pull}
history = [
    {'_id': '000000000000000000000003', 'title': 'Push day', 'type': 'strength', 'status': 'completed', 'startedAt': (today-timedelta(days=1)).isoformat(), 'notes': '', 'exercises': [exercise('Dumbbell press', 20, 10, True), exercise('Chest fly', 10, 12, True), exercise('Triceps extension', 12, 12, True)]},
    {'_id': '000000000000000000000004', 'title': 'Evening walk', 'type': 'cardio', 'status': 'completed', 'startedAt': (today-timedelta(days=2)).isoformat(), 'notes': '', 'activity': 'walking', 'durationSeconds': 2400, 'distanceKm': 4.2},
    {'_id': '000000000000000000000005', 'title': 'Pull day', 'type': 'strength', 'status': 'completed', 'startedAt': (today-timedelta(days=3)).isoformat(), 'notes': '', 'exercises': [exercise('Barbell row', 37.5, 8, True), exercise('Hammer curl', 12, 10, True)]},
]
weights = [{'_id': str(i), 'timestamp': (today-timedelta(days=(78-i)*7)).isoformat(),
    'weight': round(98-i*.17+1.1*math.sin(i*.25), 1)} for i in range(79)]
calendar = [{'date': (today-timedelta(days=i)).date().isoformat(), 'logged': i > 0, 'imported': False} for i in range(35)]
profile = {'_id': identity, 'username': 'demo', 'timezone': 'Europe/Stockholm', 'streakAnchor': {'days': 100, 'date': '2026-09-18'}}


def fixture(url):
    path = urlparse(url).path.removeprefix('/api/v1')
    if path == '/users/me': return profile
    if path == '/auth/options': return {'registrationEnabled': False}
    if path == '/streak': return {'today': today.date().isoformat(), 'timezone': profile['timezone'], 'current': 142, 'longest': 142, 'todayLogged': False, 'nextMilestone': 200, 'calendar': calendar, 'completedSessions': 164, 'activeDays': 142, 'importedDays': 0}
    if path == '/weights': return weights
    if path == '/exercises': return ['Barbell row', 'Hammer curl', 'Dumbbell press']
    if path == '/workouts/' + draft_id: return draft
    if path == '/workouts':
        items = history if 'status=completed' in url else [draft, *history[:2]]
        return {'items': items, 'total': len(items), 'offset': 0, 'limit': 20}
    if path == '/templates': return []
    raise AssertionError('Unexpected fixture request: ' + path)


class Preview(Chrome):
    def __init__(self):
        self.fixture_id = 0
        super().__init__('.readme-preview-profile', 1440, 1100)

    def handle_event(self, message):
        if message.get('method') != 'Fetch.requestPaused': return
        event = message['params']
        assert event['request']['method'] == 'GET', 'Preview must not submit account changes'
        body = base64.b64encode(json.dumps(fixture(event['request']['url'])).encode()).decode()
        self.fixture_id -= 1
        request = {'id': self.fixture_id, 'sessionId': self.session, 'method': 'Fetch.fulfillRequest', 'params': {
            'requestId': event['requestId'], 'responseCode': 200,
            'responseHeaders': [{'name': 'Content-Type', 'value': 'application/json'}, {'name': 'Cache-Control', 'value': 'no-store'}], 'body': body}}
        self.browser.stdin.write(json.dumps(request).encode()+b'\0')
        self.browser.stdin.flush()


browser = Preview()


def capture(name):
    time.sleep(1.2)
    assert browser.evaluate('document.documentElement.scrollWidth <= innerWidth')
    data = browser.call('Page.captureScreenshot', {'format': 'png'})['data']
    folder = ROOT/'docs/images'
    folder.mkdir(parents=True, exist_ok=True)
    (folder/name).write_bytes(base64.b64decode(data))


try:
    browser.call('Fetch.enable', {'patterns': [{'urlPattern': '*/api/v1/*', 'requestStage': 'Request'}]})
    browser.call('Page.navigate', {'url': 'http://localhost:3100/#/workouts'})
    browser.wait("document.body.innerText.includes('142') && document.body.innerText.includes('Push day')")
    browser.evaluate('localStorage.clear()')
    capture('workouts-desktop.png')
    browser.call('Emulation.setDeviceMetricsOverride', {'width': 360, 'height': 840, 'deviceScaleFactor': 1, 'mobile': True})
    browser.evaluate("location.hash='#/workouts/"+draft_id+"/edit'")
    browser.wait("document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
    browser.evaluate("document.querySelector('[aria-label=\"Complete Barbell row set 1\"]').click()")
    browser.wait("document.body.innerText.includes('1 of 3 sets done')")
    capture('strength-mobile.png')
    browser.evaluate("location.hash='#/weight'")
    browser.call('Emulation.setDeviceMetricsOverride', {'width': 360, 'height': 1100, 'deviceScaleFactor': 1, 'mobile': True})
    browser.wait("document.querySelector('.recharts-area-curve') && document.body.innerText.includes('Current weight')")
    capture('weight-mobile.png')
    assert not browser.errors, browser.errors
    print('README screenshots rendered with synthetic fixtures; no account data requested or modified.')
finally:
    browser.close()
