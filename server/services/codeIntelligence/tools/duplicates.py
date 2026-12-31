# TestNexus duplicate code finder (requirement 2.6 "Duplicate code"). Runs on the scanner host with python3.
#   python3 duplicates.py <source folder> [minimum lines]
# Finds blocks of at least <minimum lines> identical lines (spaces ignored; blank lines, lines with only brackets and
# import lines skipped) that appear in two or more places. Prints JSON:
#   {"blocks": [{"lines": n, "places": [{"file", "start", "end"}, ...]}], "duplicateLines": n, "codeLines": n}
import hashlib
import json
import os
import sys

ROOT = sys.argv[1]
MIN = max(4, int(sys.argv[2])) if len(sys.argv) > 2 else 8
EXT = {'php', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java', 'kt', 'cs', 'go', 'rb', 'rs', 'swift', 'scala', 'c', 'h',
       'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'vue', 'dart', 'lua', 'groovy', 'svelte'}
SKIP_DIRS = {'node_modules', 'vendor', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj'}
SKIP_START = ('import ', 'from ', '#include', 'using ', 'package ', "'use strict'", '"use strict"')
MAX_FILE = 1000000
MAX_BLOCKS = 300

files = {}  # rel path -> [(line number, normalized text)]
for dirpath, dirs, names in os.walk(ROOT):
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
    for name in names:
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        if ext not in EXT or name.endswith('.min.js'):
            continue
        p = os.path.join(dirpath, name)
        try:
            if os.path.getsize(p) > MAX_FILE:
                continue
            with open(p, encoding='utf-8', errors='ignore') as fh:
                text = fh.read()
        except OSError:
            continue
        rel = os.path.relpath(p, ROOT).replace(os.sep, '/')
        sig = []
        for n, line in enumerate(text.splitlines(), 1):
            t = ' '.join(line.split())
            if not any(c.isalnum() for c in t):
                continue  # blank or only brackets / punctuation
            if t.startswith(SKIP_START) or ('require(' in t and t.startswith(('const ', 'let ', 'var '))):
                continue  # import lines repeat naturally across files
            sig.append((n, t))
        if len(sig) >= MIN:
            files[rel] = sig

# Every window of MIN meaningful lines → where it appears.
hashes = {}
where = {}
for rel, sig in files.items():
    hs = []
    for i in range(len(sig) - MIN + 1):
        h = hashlib.sha1('\n'.join(t for _, t in sig[i:i + MIN]).encode('utf-8')).hexdigest()
        hs.append(h)
        where.setdefault(h, []).append((rel, i))
    hashes[rel] = hs

covered = {rel: set() for rel in files}
blocks = []
dup_lines = {rel: set() for rel in files}
for rel in sorted(files):
    hs = hashes[rel]
    i = 0
    while i < len(hs):
        occ = [(f, j) for f, j in where[hs[i]] if not (f == rel and abs(j - i) < MIN)]
        if i in covered[rel] or not occ:
            i += 1
            continue
        # Grow the block while the next windows match too (in every other place, in step).
        length = 0
        while i + length + 1 < len(hs) and all(j + length + 1 < len(hashes[f]) and hashes[f][j + length + 1] == hs[i + length + 1] for f, j in occ):
            length += 1
        places = [(rel, i)] + occ
        out = []
        for f, j in places[:10]:
            sig = files[f]
            out.append({'file': f, 'start': sig[j][0], 'end': sig[j + length + MIN - 1][0]})
        for f, j in places:
            for k in range(j, j + length + 1):
                covered[f].add(k)
            for k in range(j, j + length + MIN):
                dup_lines[f].add(k)
        if len(blocks) < MAX_BLOCKS:
            blocks.append({'lines': length + MIN, 'places': out, 'placeCount': len(places)})
        i += length + 1

total = sum(len(s) for s in files.values())
print(json.dumps({'blocks': blocks, 'duplicateLines': sum(len(s) for s in dup_lines.values()), 'codeLines': total,
                  'more': len(blocks) >= MAX_BLOCKS}))
