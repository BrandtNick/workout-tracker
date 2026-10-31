"""Small Chrome DevTools client shared by the icon renderer and PWA checks."""
import base64
import json
from pathlib import Path
import select
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]


class Chrome:
    def __init__(self, profile, width=360, height=840):
        self.browser = subprocess.Popen(
            ['bash', '-c', f'exec google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars --user-data-dir="{ROOT / profile}" --remote-debugging-pipe 3<&0 4>&1'],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.buffer = b''
        self.sequence = 0
        self.session = None
        self.errors = []
        target = self.call('Target.createTarget', {'url': 'about:blank'}, target=False)
        self.session = self.call('Target.attachToTarget', {'targetId': target['targetId'], 'flatten': True}, target=False)['sessionId']
        self.call('Page.enable')
        self.call('Runtime.enable')
        self.call('Network.enable')
        self.call('Emulation.setDeviceMetricsOverride', {'width': width, 'height': height, 'deviceScaleFactor': 1, 'mobile': True})

    def call(self, method, params=None, target=True):
        self.sequence += 1
        request = {'id': self.sequence, 'method': method, 'params': params or {}}
        if self.session and target:
            request['sessionId'] = self.session
        self.browser.stdin.write(json.dumps(request).encode() + b'\0')
        self.browser.stdin.flush()
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            while b'\0' in self.buffer:
                raw, self.buffer = self.buffer.split(b'\0', 1)
                message = json.loads(raw)
                self.handle_event(message)
                if message.get('method') == 'Runtime.exceptionThrown':
                    self.errors.append(message['params'])
                if message.get('id') == self.sequence:
                    if 'error' in message:
                        raise RuntimeError(message['error'])
                    return message.get('result', {})
            if select.select([self.browser.stdout], [], [], 1)[0]:
                self.buffer += self.browser.stdout.read1(65536)
        raise TimeoutError(method)

    def handle_event(self, _message):
        """Optional non-blocking event hook for browser fixture rendering."""

    def evaluate(self, expression):
        result = self.call('Runtime.evaluate', {'expression': expression, 'returnByValue': True, 'awaitPromise': True})
        if 'exceptionDetails' in result:
            raise RuntimeError(result['exceptionDetails'])
        return result.get('result', {}).get('value')

    def wait(self, expression):
        for _ in range(200):
            if self.evaluate('Boolean(' + expression + ')'):
                return
            time.sleep(0.1)
        raise AssertionError(expression + '\n' + str(self.evaluate('document.body.innerText')) + '\n' + str(self.errors))

    def click(self, text):
        selector = "[...document.querySelectorAll('button')].find(b=>b.offsetWidth && b.textContent.trim()===" + json.dumps(text) + ")"
        self.wait(selector)
        self.evaluate(selector + '.click()')

    def input(self, selector, value):
        self.evaluate("(() => {const e=document.querySelector(" + json.dumps(selector) + ");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e," + json.dumps(str(value)) + ");e.dispatchEvent(new Event('input',{bubbles:true}));})()")

    def screenshot(self, name):
        target = ROOT / 'docs/screenshots' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(base64.b64decode(self.call('Page.captureScreenshot', {'format': 'png'})['data']))

    def close(self):
        self.browser.terminate()
        self.browser.wait(timeout=10)
