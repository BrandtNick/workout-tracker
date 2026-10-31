"""Local Chrome smoke check. Uses only Python's standard library and CDP.
Run from the repository root with the Compose stack running.
Screenshots are saved in docs/screenshots; created demo sessions are removed.
"""
import base64
import json
from pathlib import Path
import select
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
browser = subprocess.Popen(
    ['bash', '-c', f'exec google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars --user-data-dir="{ROOT}/.browser-check-profile" --remote-debugging-pipe 3<&0 4>&1'],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
)
buffer = b''
sequence = 0
session = None
created_ids = []
created_template_ids = []
page_errors = []

def call(method, params=None, target=True):
    global sequence, buffer
    sequence += 1
    request = {'id': sequence, 'method': method, 'params': params or {}}
    if session and target:
        request['sessionId'] = session
    browser.stdin.write(json.dumps(request).encode() + b'\0')
    browser.stdin.flush()
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        while b'\0' in buffer:
            raw, buffer = buffer.split(b'\0', 1)
            message = json.loads(raw)
            if message.get('method') == 'Runtime.exceptionThrown':
                page_errors.append(message['params'])
            if message.get('id') == sequence:
                if 'error' in message:
                    raise RuntimeError(message['error'])
                return message.get('result', {})
        if select.select([browser.stdout], [], [], 1)[0]:
            buffer += browser.stdout.read1(65536)
    raise TimeoutError(method)

def evaluate(expression):
    result = call('Runtime.evaluate', {'expression': expression, 'returnByValue': True, 'awaitPromise': True})
    if 'exceptionDetails' in result:
        raise RuntimeError(result['exceptionDetails'])
    return result.get('result', {}).get('value')

def wait_for(expression):
    for _ in range(150):
        if evaluate('Boolean(' + expression + ')'):
            return
        time.sleep(0.1)
    raise AssertionError(expression + '\n' + str(evaluate('({url:location.href, state:document.readyState, html:document.body.innerHTML.slice(0,5000), resources:performance.getEntriesByType("resource").map(r=>r.name)})')) + '\n' + str(page_errors))

def click(text):
    wait_for("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===" + json.dumps(text) + ")")
    evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===" + json.dumps(text) + ").click()")

def input_value(selector, value):
    evaluate("(() => {const e=document.querySelector(" + json.dumps(selector) + ");if(!e)throw Error('Missing input');const prototype=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(e," + json.dumps(str(value)) + ");e.dispatchEvent(new Event('input',{bubbles:true}));})()")

def screenshot(name):
    time.sleep(0.5)
    result = call('Page.captureScreenshot', {'format': 'png'})
    (ROOT / 'docs' / 'screenshots' / name).write_bytes(base64.b64decode(result['data']))

def route(path):
    evaluate('location.hash=' + json.dumps('#' + path))
    time.sleep(0.2)

def get_streak():
    return evaluate("fetch('/api/v1/streak').then(r=>r.json())")

try:
    target = call('Target.createTarget', {'url': 'about:blank'}, target=False)
    session = call('Target.attachToTarget', {'targetId': target['targetId'], 'flatten': True}, target=False)['sessionId']
    call('Page.enable'); call('Runtime.enable')
    call('Emulation.setDeviceMetricsOverride', {'width': 360, 'height': 840, 'deviceScaleFactor': 1, 'mobile': True})
    call('Emulation.setTouchEmulationEnabled', {'enabled': True})
    call('Page.navigate', {'url': 'http://localhost:3100/'})
    wait_for("document.readyState==='complete' && location.origin==='http://localhost:3100'")
    evaluate("fetch('/api/v1/auth',{method:'DELETE'})")
    call('Page.reload')
    time.sleep(0.6)
    wait_for("document.querySelector('input[autocomplete=username]')")
    input_value('input[autocomplete=username]', 'test'); input_value('input[type=password]', 'test')
    click('Sign in')
    wait_for("document.body.innerText.includes('Your training') && document.body.innerText.includes('Current streak')")
    baseline = get_streak()['current']
    evaluate("fetch('/api/v1/users/me').then(r=>r.json()).then(u=>{localStorage.removeItem('workout-tracker:draft:'+u._id+':new-strength');localStorage.removeItem('workout-tracker:draft:'+u._id+':new-cardio');})")
    assert baseline >= 0
    original_anchor = evaluate("fetch('/api/v1/users/me').then(r=>r.json()).then(u=>u.streakAnchor?.days?.toString() || '')")
    assert evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Overview overflows horizontally'
    screenshot('workouts-mobile.png')
    click('Start workout')
    wait_for("document.body.innerText.includes('Walking, running, bike or conditioning')")
    screenshot('choose-workout-mobile.png')
    route('/workouts/new/strength')
    click('Add exercise')
    click('Barbell row')
    wait_for("document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
    input_value('input[aria-label="Barbell row set 1 weight"]', 47.5)
    time.sleep(0.4)
    call('Page.reload')
    time.sleep(0.6)
    wait_for("document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')?.value==='47.5'")
    print('Strength draft survives refresh, with edited weights.')
    evaluate("document.querySelector('[aria-label=\"Complete Barbell row set 1\"]').click()")
    wait_for("document.body.innerText.includes('Rest')")
    assert not evaluate("document.querySelector('nav[aria-label=\"Main navigation\"]')"), 'Logging navigation should be hidden'
    screenshot('strength-mobile.png')
    click('Save draft')
    wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}$/)")
    strength_id = evaluate('location.hash.split("/")[2]')
    created_ids.append(strength_id)
    assert get_streak()['current'] == baseline, 'Draft incremented streak'
    click('Continue workout')
    wait_for("document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
    click('Finish workout')
    wait_for("document.body.innerText.includes('Edit workout')")
    assert get_streak()['current'] == baseline + 1
    print('Account draft resumes and completed strength increments the streak once.')
    route('/workouts/new/cardio')
    wait_for("document.querySelector('select[aria-label=\"Cardio activity\"]')")
    evaluate("(() => {const e=document.querySelector('select[aria-label=\"Cardio activity\"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'walking');e.dispatchEvent(new Event('change',{bubbles:true}));})()")
    input_value('input[type=number]', 20)
    screenshot('cardio-mobile.png')
    click('Save workout')
    wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}$/) && document.body.innerText.includes('20 min')")
    cardio_id = evaluate('location.hash.split("/")[2]'); created_ids.append(cardio_id)
    assert get_streak()['current'] == baseline + 1, 'Second same-day session incremented streak'
    print('Walking saves with duration only; two same-day sessions count once.')
    click('Edit workout')
    wait_for("document.querySelector('select[aria-label=\"Cardio activity\"]')")
    input_value('input[type=number]', 25)
    click('Save changes')
    wait_for("document.body.innerText.includes('25 min') && document.body.innerText.includes('Edit workout')")
    print('Completed cardio session edits persist.')
    evaluate('window.confirm=()=>true')
    click('Delete workout')
    wait_for("location.hash==='#/workouts'")
    created_ids.remove(cardio_id)
    assert get_streak()['current'] == baseline + 1
    route('/workouts/' + strength_id)
    wait_for("document.body.innerText.includes('Edit workout')")
    click('Delete workout')
    wait_for("location.hash==='#/workouts'")
    created_ids.remove(strength_id)
    assert get_streak()['current'] == baseline
    print('Deleting sessions recalculates the streak correctly.')
    route('/weight')
    wait_for("document.body.innerText.includes('Current weight') && document.querySelector('.recharts-area-curve')")
    assert evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Weight page overflows horizontally'
    screenshot('weight-mobile.png')
    route('/progress')
    wait_for("document.body.innerText.includes('Cardio totals')")
    screenshot('progress-mobile.png')
    imported_samples = evaluate("(async()=>{let items=[];for(let offset=0;offset<1000;offset+=100){const page=await fetch('/api/v1/workouts?limit=100&offset='+offset).then(r=>r.json());items.push(...page.items);if(offset+100>=page.total)break;}return {ride:items.find(w=>w.import&&w.type==='cardio'&&w.activity==='bike'&&w.durationSeconds===null)?._id,circuit:items.find(w=>w.import&&w.type==='cardio'&&w.activity==='conditioning'&&w.drills?.length)?._id,strength:items.find(w=>w.import&&w.type==='strength'&&w.exercises.some(e=>e.sets.some(s=>s.weight===null)))?._id,templateSource:items.find(w=>w.type==='strength'&&w.exercises.some(e=>e.name==='Barbell row'&&e.sets.length))?._id};})()")
    if imported_samples.get('ride'):
        route('/workouts/' + imported_samples['ride'])
        wait_for("document.body.innerText.includes('Duration not recorded') && document.body.innerText.includes('Time not recorded')")
        assert '0 min' not in evaluate('document.body.innerText')
    if imported_samples.get('circuit'):
        route('/workouts/' + imported_samples['circuit'])
        wait_for("document.body.innerText.includes('Conditioning') && document.body.innerText.includes('Discord')")
        screenshot('conditioning-import-mobile.png')
    if imported_samples.get('strength'):
        route('/workouts/' + imported_samples['strength'])
        wait_for("document.body.innerText.includes('Load not recorded')")
    if any(imported_samples.values()):
        print('Imported distance-only rides, date-only entries, circuit details and unknown loads render correctly.')
    source_id = imported_samples.get('templateSource')
    if source_id:
        original_source = evaluate("fetch('/api/v1/workouts/" + source_id + "').then(r=>r.json())")
        route('/workouts/' + source_id)
        click('Save as template')
        wait_for("document.body.innerText.includes('New template') && document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
        assert not evaluate("document.querySelector('input[type=datetime-local]')")
        assert not evaluate("document.querySelector('input[type=checkbox]')")
        template_name = 'Browser check Pull ' + str(int(time.time()))
        input_value('input[maxlength="100"]', template_name)
        input_value('input[aria-label="Barbell row set 1 weight"]', 41.5)
        assert evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Template editor overflows horizontally'
        screenshot('template-editor-mobile.png')
        click('Save template')
        wait_for("location.hash==='#/templates' && document.body.innerText.includes(" + json.dumps(template_name) + ")")
        template_id = evaluate("fetch('/api/v1/templates').then(r=>r.json()).then(items=>items.find(t=>t.name===" + json.dumps(template_name) + ")._id)")
        created_template_ids.append(template_id)
        assert get_streak()['current'] == baseline
        screenshot('templates-mobile.png')
        evaluate("document.querySelector('[aria-label=" + json.dumps('Start ' + template_name) + "]').click()")
        wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}\/edit$/) && document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
        first_id = evaluate('location.hash.split("/")[2]'); created_ids.append(first_id)
        first_draft = evaluate("fetch('/api/v1/workouts/" + first_id + "').then(r=>r.json())")
        assert first_draft['status'] == 'draft'
        assert first_draft['templateId'] == template_id
        assert all(not s['completed'] for e in first_draft['exercises'] for s in e['sets'])
        assert evaluate("Date.now()-Date.parse(" + json.dumps(first_draft['startedAt']) + ")<10000")
        assert evaluate("document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]').value") == '41.5'
        input_value('input[aria-label="Barbell row set 1 weight"]', 50.5)
        click('Save draft')
        wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}$/) && document.body.innerText.includes('Continue workout')")
        saved_plan = evaluate("fetch('/api/v1/templates/" + template_id + "').then(r=>r.json())")
        assert saved_plan['plan']['exercises'][0]['sets'][0]['weight'] == 41.5
        route('/templates/' + template_id + '/edit')
        wait_for("document.body.innerText.includes('Edit template') && document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')")
        input_value('input[aria-label="Barbell row set 1 weight"]', 42.5)
        click('Save template')
        wait_for("location.hash==='#/templates'")
        assert evaluate("fetch('/api/v1/workouts/" + first_id + "').then(r=>r.json()).then(w=>w.exercises[0].sets[0].weight)") == 50.5
        evaluate("document.querySelector('[aria-label=" + json.dumps('Start ' + template_name) + "]').click()")
        wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}\/edit$/) && document.querySelector('input[aria-label=\"Barbell row set 1 weight\"]')?.value==='42.5'")
        second_id = evaluate('location.hash.split("/")[2]'); created_ids.append(second_id)
        route('/templates')
        evaluate('window.confirm=()=>true')
        evaluate("document.querySelector('[aria-label=" + json.dumps('Delete ' + template_name) + "]').click()")
        wait_for("!document.querySelector('[aria-label=" + json.dumps('Start ' + template_name) + "]')")
        created_template_ids.remove(template_id)
        assert evaluate("fetch('/api/v1/workouts/" + first_id + "').then(r=>r.status)") == 200
        assert evaluate("fetch('/api/v1/workouts/" + source_id + "').then(r=>r.json())") == original_source
        assert get_streak()['current'] == baseline
        print('Templates save from history, start unchecked, edit independently, and delete without changing past workouts or streaks.')
    route('/templates/new/cardio')
    wait_for("document.body.innerText.includes('New template') && document.querySelector('select[aria-label=\"Cardio activity\"]')")
    circuit_name = 'Browser check Circuit ' + str(int(time.time()))
    input_value('input[maxlength="100"]', circuit_name)
    evaluate("(() => {const e=document.querySelector('select[aria-label=\"Cardio activity\"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'conditioning');e.dispatchEvent(new Event('change',{bubbles:true}));})()")
    wait_for("document.querySelector('textarea[aria-label=\"Workout notes\"]')")
    input_value('textarea[aria-label="Workout notes"]', 'High knees, twists, uppercuts · 3x90')
    click('Save template')
    wait_for("location.hash==='#/templates' && document.body.innerText.includes(" + json.dumps(circuit_name) + ")")
    circuit_template_id = evaluate("fetch('/api/v1/templates').then(r=>r.json()).then(items=>items.find(t=>t.name===" + json.dumps(circuit_name) + ")._id)")
    created_template_ids.append(circuit_template_id)
    evaluate("document.querySelector('[aria-label=" + json.dumps('Start ' + circuit_name) + "]').click()")
    wait_for(r"location.hash.match(/^#\/workouts\/[a-f0-9]{24}\/edit$/) && document.querySelector('textarea[aria-label=\"Workout notes\"]')")
    circuit_draft_id = evaluate('location.hash.split("/")[2]'); created_ids.append(circuit_draft_id)
    assert evaluate("document.querySelector('textarea[aria-label=\"Workout notes\"]').value") == 'High knees, twists, uppercuts · 3x90'
    assert get_streak()['current'] == baseline
    print('Conditioning templates preserve editable circuit instructions.')
    route('/settings')
    wait_for("document.body.innerText.includes('Bring your streak with you')")
    assert evaluate("document.querySelector('input[type=number]').value") == original_anchor
    route('/workouts')
    call('Emulation.setDeviceMetricsOverride', {'width':1440,'height':1100,'deviceScaleFactor':1,'mobile':False})
    call('Page.reload')
    time.sleep(0.6)
    wait_for("document.body.innerText.includes('Current streak')")
    screenshot('workouts-desktop.png')
    evaluate("document.querySelector('button[aria-label=\"Your account\"]').click()")
    click('Sign out')
    wait_for("document.querySelector('input[autocomplete=username]')")
    input_value('input[autocomplete=username]', 'test'); input_value('input[type=password]', 'test')
    click('Sign in')
    wait_for("document.body.innerText.includes('Current streak')")
    print('Signing out and back in works without a page reload.')
    assert not page_errors, page_errors
    print('Weight dashboard, progress, settings, desktop layout: no uncaught browser errors.')
finally:
    for workout_id in created_ids:
        try:
            evaluate("fetch('/api/v1/workouts/" + workout_id + "',{method:'DELETE'})")
        except Exception:
            pass
    for template_id in created_template_ids:
        try:
            evaluate("fetch('/api/v1/templates/" + template_id + "',{method:'DELETE'})")
        except Exception:
            pass
    browser.terminate()
    browser.wait(timeout=10)
