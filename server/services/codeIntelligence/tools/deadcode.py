# TestNexus unused-code finder (requirement 2.6 "Unused or dead code where supported"). Runs on the scanner host with python3,
# standard library only.   python3 deadcode.py <source folder>
# A function or class whose name appears nowhere else in the repository's code is reported as "possibly unused".
#   Python: definitions read with the ast module; decorated ones (@app.route, @pytest.fixture …) are skipped because
#           a framework calls them.  JavaScript / TypeScript / PHP / Go: function definitions found by pattern;
#           exported / public ones are skipped (another project may use them).
# Limited: code called by name from configuration, reflection or another repository can still show up.
# Prints JSON: {"items": [{"file", "line", "name", "kind", "language"}], "definitions": n, "more": bool}
import ast
import json
import os
import re
import sys

ROOT = sys.argv[1]
SKIP_DIRS = {'node_modules', 'vendor', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj', 'migrations'}
CODE_EXT = {'py', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'vue', 'svelte', 'php', 'go', 'html', 'htm', 'twig', 'blade', 'json', 'yml', 'yaml', 'toml', 'cfg', 'ini'}
MAX_FILE = 1000000
MAX_ITEMS = 300
# Names that frameworks and runtimes call by themselves.
ENTRY = {'main', 'init', 'setup', 'teardown', 'setUp', 'tearDown', 'handler', 'handle', 'render', 'constructor', 'run',
         'create_app', 'application', 'app', 'lambda_handler', 'get', 'post', 'put', 'patch', 'delete', 'mounted', 'created',
         'data', 'computed', 'beforeEach', 'afterEach', 'componentDidMount', 'componentWillUnmount', 'ngOnInit', 'ngOnDestroy',
         'index', 'show', 'store', 'update', 'destroy', 'edit', 'boot', 'register', 'up', 'down'}
WORD = re.compile(r'[A-Za-z_$][\w$]*')

texts = {}
for dirpath, dirs, names in os.walk(ROOT):
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith('.')]
    for name in names:
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        if ext not in CODE_EXT or name.endswith('.min.js'):
            continue
        p = os.path.join(dirpath, name)
        try:
            if os.path.getsize(p) > MAX_FILE:
                continue
            with open(p, encoding='utf-8', errors='ignore') as fh:
                texts[os.path.relpath(p, ROOT).replace(os.sep, '/')] = fh.read()
        except OSError:
            continue

# How often each name appears in all the code (definitions included).
counts = {}
for text in texts.values():
    for w in WORD.findall(text):
        counts[w] = counts.get(w, 0) + 1

defs = []  # (file, line, name, kind, language)
for rel, text in texts.items():
    ext = rel.rsplit('.', 1)[-1].lower()
    if ext == 'py':
        try:
            tree = ast.parse(text)
        except (SyntaxError, ValueError):
            continue
        exported = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == '__all__' for t in node.targets):
                if isinstance(node.value, (ast.List, ast.Tuple)):
                    exported.update(e.value for e in node.value.elts if isinstance(e, ast.Constant) and isinstance(e.value, str))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                if node.decorator_list or node.name.startswith('__') or node.name in exported:
                    continue
                kind = 'class' if isinstance(node, ast.ClassDef) else 'function'
                defs.append((rel, node.lineno, node.name, kind, 'Python'))
    elif ext in ('js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx'):
        for n, line in enumerate(text.splitlines(), 1):
            if re.match(r'\s*export\b', line):
                continue
            m = re.match(r'\s*(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(', line) \
                or re.match(r'\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)', line)
            if m:
                defs.append((rel, n, m.group(1), 'function', 'JavaScript / TypeScript'))
    elif ext == 'php':
        for n, line in enumerate(text.splitlines(), 1):
            m = re.match(r'\s*(?:(?:private|protected)\s+(?:static\s+)?)?function\s+&?\s*([A-Za-z_]\w*)\s*\(', line)
            if m and not re.match(r'\s*public\b', line) and not m.group(1).startswith('__'):
                defs.append((rel, n, m.group(1), 'function', 'PHP'))
    elif ext == 'go':
        for n, line in enumerate(text.splitlines(), 1):
            m = re.match(r'func\s+(?:\([^)]*\)\s*)?([a-z_]\w*)\s*\(', line)  # lower-case = not exported
            if m:
                defs.append((rel, n, m.group(1), 'function', 'Go'))

items = []
for rel, line, name, kind, lang in defs:
    if name in ENTRY or name.lower().startswith('test') or len(name) < 3:
        continue
    if counts.get(name, 0) <= 1:
        items.append({'file': rel, 'line': line, 'name': name, 'kind': kind, 'language': lang})

print(json.dumps({'items': items[:MAX_ITEMS], 'definitions': len(defs), 'more': len(items) > MAX_ITEMS}))
