"""Preview/import the personal Discord log using the Compose API container."""
import argparse
import json
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument('--username', required=True)
parser.add_argument('--apply', action='store_true')
parser.add_argument('--replace-demo', action='store_true')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
source = (root / 'message.txt').read_text()
supplement_file = root / 'message-supplement.txt'
supplement = supplement_file.read_text() if supplement_file.exists() else ''
command = ['docker', 'compose', 'exec', '-T', 'api', 'node', 'scripts/import-discord.js', '--stdin-json', '--username', args.username]
if args.apply:
    command.append('--apply')
if args.replace_demo:
    command.append('--replace-demo')
result = subprocess.run(command, cwd=root, input=json.dumps({'source': source, 'supplement': supplement}), text=True)
raise SystemExit(result.returncode)
