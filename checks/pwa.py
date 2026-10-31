"""Check the production PWA locally without creating account records.

Run after the client build, with Compose on port 3100:
    python3 checks/pwa.py
Uses a temporary localhost preview and a separate Chrome profile.
"""
import http.client
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import socket
import threading
from chrome import Chrome, ROOT

DIST = ROOT / 'client/dist'
assert (DIST / 'sw.js').exists(), 'Build the client first.'


class Preview(SimpleHTTPRequestHandler):
    worker_override = None
    offline_mode = False

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DIST), **kwargs)

    def log_message(self, *_args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def dispatch(self):
        # CDP's page-level offline emulation does not cover the worker's own
        # network context. Drop those connections too, like a real outage.
        if self.offline_mode:
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()
            return
        if self.path.startswith('/api/'):
            connection = http.client.HTTPConnection('127.0.0.1', 3100, timeout=10)
            try:
                body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
                headers = {key: value for key, value in self.headers.items() if key.lower() not in ('host', 'connection')}
                connection.request(self.command, self.path, body=body, headers=headers)
                response = connection.getresponse()
                data = response.read()
                self.send_response(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in ('connection', 'transfer-encoding', 'content-length'):
                        self.send_header(key, value)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                try:
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            finally:
                connection.close()
        elif self.path == '/sw.js' and self.worker_override:
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.end_headers()
            self.wfile.write(self.worker_override)
        elif self.command == 'GET':
            super().do_GET()
        else:
            self.send_error(405)

    do_GET = do_POST = do_PUT = do_DELETE = dispatch


server = ThreadingHTTPServer(('127.0.0.1', 0), Preview)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://localhost:{server.server_port}'
browser = Chrome('.pwa-check-profile')


def offline(value):
    Preview.offline_mode = value
    browser.call('Network.emulateNetworkConditions', {'offline': value, 'latency': 0, 'downloadThroughput': -1, 'uploadThroughput': -1})


def route(path):
    browser.evaluate('location.hash=' + json.dumps('#' + path))


def state():
    return browser.evaluate("(async()=>{const get=p=>fetch('/api/v1'+p).then(r=>r.json());const [workouts,weights,templates,streak]=await Promise.all([get('/workouts?limit=1'),get('/weights'),get('/templates'),get('/streak')]);return {workouts:workouts.total,weights,templates,streak};})()")


try:
    browser.call('Storage.clearDataForOrigin', {'origin': base, 'storageTypes': 'all'})
    browser.call('Page.navigate', {'url': base})
    browser.wait("document.querySelector('input[autocomplete=username]')")
    browser.input('input[autocomplete=username]', 'test')
    browser.input('input[type=password]', 'test')
    browser.click('Sign in')
    browser.wait("document.body.innerText.includes('Current streak')")
    baseline = state()
    browser.wait('navigator.serviceWorker.controller')
    browser.wait("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')")
    manifest = browser.call('Page.getAppManifest')
    assert not manifest.get('errors'), manifest
    errors = browser.call('Page.getInstallabilityErrors').get('installabilityErrors', [])
    assert not errors, errors
    icons = browser.evaluate("(async()=>{const m=await fetch('/manifest.json').then(r=>r.json());return Promise.all(m.icons.map(async icon=>{const image=new Image();image.src=icon.src;await image.decode();return {width:image.naturalWidth,height:image.naturalHeight,purpose:icon.purpose};}));})()")
    assert any(i['width'] == 192 for i in icons)
    assert any(i['width'] == 512 and i['purpose'] == 'maskable' for i in icons)
    assert all(i['width'] == i['height'] for i in icons)
    print('Production manifest passes Chrome installability checks; 192/512/maskable icons decode.')

    route('/workouts/new/strength')
    browser.click('Add exercise')
    browser.click('Barbell row')
    selector = 'input[aria-label="Barbell row set 1 weight"]'
    browser.wait('document.querySelector(' + json.dumps(selector) + ')')
    browser.input(selector, 48.5)
    browser.wait("Object.values(localStorage).some(value=>value.includes('48.5'))")
    offline(True)
    browser.wait("document.body.innerText.includes('Offline ·')")
    browser.click('Save draft')
    browser.wait("document.body.innerText.includes('You’re offline. Reconnect and try saving again.')")
    assert browser.evaluate('document.documentElement.scrollWidth <= innerWidth')
    browser.screenshot('pwa-offline-editor-mobile.png')
    browser.call('Page.reload')
    browser.wait("document.title==='Offline · Workout Tracker'")
    assert browser.evaluate("Object.values(localStorage).some(value=>value.includes('48.5'))")
    browser.screenshot('pwa-offline-mobile.png')
    offline(False)
    browser.click('Try again')
    browser.wait('document.querySelector(' + json.dumps(selector) + ')?.value===\'48.5\'')
    assert state() == baseline, 'Offline save was queued or changed account data'
    cached = browser.evaluate("(async()=>{const urls=[];for(const name of await caches.keys()){if(!name.startsWith('workout-tracker-static-'))continue;for(const request of await (await caches.open(name)).keys())urls.push(request.url);}return urls;})()")
    assert cached and not any('/api/' in url for url in cached), cached
    assert not any(url.endswith('/index.html') for url in cached), cached
    print('Offline saves fail clearly, refresh shows the offline screen, and the local draft resumes after reconnecting. Private API data is never cached.')

    worker = (DIST / 'sw.js').read_text()
    Preview.worker_override = worker.replace('workout-tracker-static-', 'workout-tracker-static-update-test-', 1).encode()
    browser.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update())')
    browser.wait('navigator.serviceWorker.getRegistration().then(r=>Boolean(r.waiting))')
    browser.wait("document.body.innerText.includes('Update ready ·')")
    assert not browser.evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Update app')"), 'Reload offered in an editor'
    browser.screenshot('pwa-update-editor-mobile.png')
    main_session = browser.session
    target = browser.call('Target.createTarget', {'url': base + '/#/templates'}, target=False)
    other_session = browser.call('Target.attachToTarget', {'targetId': target['targetId'], 'flatten': True}, target=False)['sessionId']
    browser.session = other_session
    browser.call('Page.enable')
    browser.call('Runtime.enable')
    browser.wait("document.body.innerText.includes('Push')")
    browser.evaluate("window.__unchangedTab='still here'")
    browser.session = main_session
    route('/workouts')
    browser.wait("document.body.innerText.includes('A new version is ready.') && document.body.innerText.includes('Current streak')")
    browser.screenshot('pwa-update-mobile.png')
    browser.evaluate('window.__beforeUpdate=true')
    browser.click('Update app')
    browser.wait("!window.__beforeUpdate && document.body.innerText.includes('Current streak')")
    browser.session = other_session
    assert browser.evaluate("window.__unchangedTab==='still here'"), 'Another tab was reloaded'
    route('/progress')
    browser.wait("document.body.innerText.includes('Cardio totals')")
    browser.session = main_session
    assert browser.evaluate("Object.values(localStorage).some(value=>value.includes('48.5'))")
    print('Updates wait during logging, apply on request, retain drafts, and leave another open tab running.')

    route('/settings')
    browser.wait("document.body.innerText.includes('Phone app')")
    browser.evaluate("(()=>{const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{window.__promptCalled=true;};event.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(event);})()")
    browser.click('Install Workout Tracker')
    browser.wait('window.__promptCalled')
    assert not browser.evaluate("document.body.innerText.includes('running as an installed app')"), 'Dismissal incorrectly marked app installed'
    browser.evaluate("window.dispatchEvent(new Event('appinstalled'))")
    browser.wait("document.body.innerText.includes('running as an installed app')")
    browser.screenshot('pwa-installed-settings-mobile.png')
    assert state() == baseline, 'PWA check changed workouts, weights, templates or streak'
    assert not browser.errors, browser.errors
    print('Install controls handle dismissal and installation; account data is unchanged. No uncaught browser errors.')
finally:
    browser.close()
    server.shutdown()
    server.server_close()
