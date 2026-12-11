# TestNexus AI code review: choose the source files the AI reviews. Runs on the scanner host, standard library only.
#   python3 pickfiles.py <source folder> <max files> <max characters>
# Security-relevant files first (routes, controllers, login, API, upload, database, admin …), then larger files.
# Never chosen: secret / key / environment files, tests, generated, vendor and minified code.
# Prints JSON: {"files": [{"file", "text"}], "candidates": n}
import json
import os
import re
import sys

ROOT = sys.argv[1]
MAX_FILES = int(sys.argv[2]) if len(sys.argv) > 2 else 8
MAX_CHARS = int(sys.argv[3]) if len(sys.argv) > 3 else 60000
PER_FILE = 15000
EXT = {'py', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'vue', 'php', 'java', 'kt', 'cs', 'go', 'rb', 'rs', 'c', 'cpp', 'cc', 'h', 'hpp', 'scala', 'swift', 'sql'}
SKIP_DIRS = {'node_modules', 'vendor', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj', 'migrations', 'coverage', 'public', 'static', 'assets'}
SECRET_NAME = re.compile(r'(^\.env|secret|credential|password|\.pem$|\.key$|id_rsa|\.p12$|\.pfx$)', re.I)
TEST_NAME = re.compile(r'(^test_|_test\.|\.test\.|\.spec\.|tests?/|__tests__|/spec/|fixtures?/|mocks?/)', re.I)
IMPORTANT = re.compile(r'(route|controller|handler|view|api|auth|login|session|user|admin|account|upload|file|db|query|model|repository|service|server|app|main|middleware|security|payment|order|token|password)', re.I)

candidates = []
for dirpath, dirs, names in os.walk(ROOT):
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith('.')]
    for name in names:
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        rel = os.path.relpath(os.path.join(dirpath, name), ROOT).replace(os.sep, '/')
        if ext not in EXT or name.endswith('.min.js') or SECRET_NAME.search(name) or TEST_NAME.search(rel):
            continue
        try:
            size = os.path.getsize(os.path.join(dirpath, name))
        except OSError:
            continue
        if size < 200 or size > 200000:
            continue
        score = (10 if IMPORTANT.search(rel) else 0) + min(size, 40000) / 4000.0
        candidates.append((score, rel))

candidates.sort(reverse=True)
files, total = [], 0
for _, rel in candidates:
    if len(files) >= MAX_FILES or total >= MAX_CHARS:
        break
    try:
        with open(os.path.join(ROOT, rel), encoding='utf-8', errors='ignore') as fh:
            text = fh.read(min(PER_FILE, MAX_CHARS - total))
    except OSError:
        continue
    files.append({'file': rel, 'text': text})
    total += len(text)

print(json.dumps({'files': files, 'candidates': len(candidates)}))
