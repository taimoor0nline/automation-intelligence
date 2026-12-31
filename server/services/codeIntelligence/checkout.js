'use strict';
// CI-003: turn a branch, pull request or commit into the exact commit SHA that is scanned.
// CI-004: download that commit read-only into an isolated folder on the scanner host and remove it afterwards.
// The GitHub token is only sent as an HTTP header by this server; it never appears in a command, file or log.
const fs = require('fs');
const path = require('path');
const { githubHeaders, repoParts } = require('../sourceAwareService');
const runner = require('./runner');

const MAX_MB = Math.max(10, Math.min(Number(process.env.CI_MAX_REPO_MB || 500), 4000));

async function github(repository, urlPath) {
  const res = await fetch('https://api.github.com' + urlPath, { headers: githubHeaders(repository) });
  if (res.status === 404) throw Object.assign(new Error('Not found on GitHub (or the repository is private and needs a token).'), { statusCode: 404 });
  // 422 = the branch / commit name does not exist in this repository (e.g. "main" when the repository uses "master").
  if (res.status === 422) throw Object.assign(new Error('Not found in this repository: check the branch, pull request or commit name (for example "master" instead of "main"). Pick it from the list.'), { statusCode: 400 });
  if (!res.ok) throw Object.assign(new Error('GitHub request failed (' + res.status + ').'), { statusCode: 502 });
  return res.json();
}

// Branch → its latest commit; pull request → its head commit; commit → its full SHA.
const gitlab = require('../gitlabSource');
const isGitLab = (repository) => String(repository?.provider || '').toLowerCase() === 'gitlab';
// Other Git server (provider 'git'): everything through the git tool (../gitSource.js).
const isGit = (repository) => String(repository?.provider || '').toLowerCase() === 'git';
const otherGit = () => require('../gitSource');

async function resolveCommit(repository, type, target) {
  if (isGitLab(repository)) return gitlab.resolveCommit(repository, type, target);
  if (isGit(repository)) return otherGit().resolveCommit(repository, type, target);
  const { owner, repo } = repoParts(repository.repo_full_name);
  const base = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
  if (type === 'PULL_REQUEST') {
    const pr = await github(repository, base + '/pulls/' + encodeURIComponent(target));
    return { sha: pr.head.sha, label: 'Pull request #' + pr.number + ' · ' + pr.title };
  }
  const c = await github(repository, base + '/commits/' + encodeURIComponent(target)).catch((e) => {
    if (e.statusCode === 400) throw Object.assign(new Error((type === 'COMMIT' ? 'Commit ' : 'Branch ') + "'" + target + "' was not found in " + repository.repo_full_name + '. Pick it from the list' + (type === 'BRANCH' ? ' (this repository may use "master" or another name).' : '.')), { statusCode: 400 });
    throw e;
  });
  return { sha: c.sha, label: (type === 'COMMIT' ? 'Commit ' : 'Branch ' + target + ' @ ') + c.sha.slice(0, 7) };
}

// GitLab: fetch exactly one commit with git (shallow, no history) — GitLab's archive download is unreliable,
// and a merge request from a fork is only reachable through refs/merge-requests/<iid>/head.
// A token goes to git only as an environment variable (GIT_CONFIG_* auth header), never in a command line or file.
async function gitlabCheckout(repository, sha, runId, opts = {}) {
  const dir = runner.workDir(runId);
  const src = '$HOME/tnscans/' + runId + '/src';
  const url = gitlab.baseUrl(repository) + '/' + String(repository.repo_full_name) + '.git';
  const ref = opts.type === 'PULL_REQUEST' ? 'refs/merge-requests/' + String(opts.target).replace(/\D/g, '') + '/head' : sha;
  const token = gitlab.tokenFor(repository);
  const secretEnv = token ? { TN_GIT_AUTH: 'Authorization: Basic ' + Buffer.from('oauth2:' + token).toString('base64') } : null;
  const r = await runner.runScript(dir, 'checkout',
    'set -e\nrm -rf "$HOME/tnscans/' + runId + '"\nmkdir -p "' + src + '"\ncd "' + src + '"\ngit init -q .\n' +
    'if [ -n "$TN_GIT_AUTH" ]; then export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="$TN_GIT_AUTH"; fi\n' +
    'export GIT_TERMINAL_PROMPT=0\n' +
    'git fetch -q --depth 1 ' + runner.q(url) + ' ' + runner.q(ref) + '\n' +
    'git -c advice.detachedHead=false checkout -q FETCH_HEAD\n' +
    'echo "head=$(git rev-parse HEAD)"\n' +
    'rm -rf .git\n' + // only the files of this commit are scanned
    'chmod -R a-w .\n' + // read-only checkout
    'echo "files=$(find . -type f | wc -l)"', 10 * 60 * 1000, secretEnv);
  if (r.code !== 0) throw new Error('Could not get the code from GitLab: ' + (r.stderr || r.stdout).replace(/Authorization:[^\n]*/gi, '[hidden]').slice(0, 300));
  const head = (r.stdout.match(/head=([0-9a-f]{40})/) || [])[1];
  if (head && sha && head !== sha && opts.type !== 'PULL_REQUEST') throw new Error('GitLab returned a different commit than requested.');
  return { files: Number((r.stdout.match(/files=(\d+)/) || [])[1] || 0), bytes: 0, head };
}

// GitHub archive download: written straight to disk (not held in memory), with its own time limit, and retried when
// the connection drops ("terminated", reset, timeout) — big repositories used to fail on a single dropped connection.
const DOWNLOAD_TRIES = 3;
const DOWNLOAD_MS = Math.max(60, Number(process.env.CI_DOWNLOAD_TIMEOUT_SECONDS || 600)) * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function downloadGithubArchive(repository, sha, archive) {
  const { owner, repo } = repoParts(repository.repo_full_name);
  const url = 'https://api.github.com/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/tarball/' + encodeURIComponent(sha);
  const limit = MAX_MB * 1024 * 1024;
  let last = null;
  for (let attempt = 1; attempt <= DOWNLOAD_TRIES; attempt++) {
    let out = null;
    try {
      const res = await fetch(url, { headers: githubHeaders(repository), redirect: 'follow', signal: AbortSignal.timeout(DOWNLOAD_MS) });
      if (!res.ok) {
        // 4xx (not found, no access) will not get better by retrying; 5xx / rate limits may.
        const err = Object.assign(new Error('Could not download the code from GitHub (' + res.status + ').'), { statusCode: 502, final: res.status < 500 && res.status !== 429 });
        throw err;
      }
      out = fs.createWriteStream(archive);
      let bytes = 0;
      for await (const chunk of res.body) {
        bytes += chunk.length;
        if (bytes > limit) throw Object.assign(new Error('Repository archive is larger than ' + MAX_MB + ' MB (CI_MAX_REPO_MB).'), { final: true });
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
      return bytes;
    } catch (err) {
      if (out) { try { out.destroy(); } catch {} }
      try { fs.unlinkSync(archive); } catch {}
      last = err;
      if (err.final || attempt === DOWNLOAD_TRIES) break;
      console.warn('[code-intelligence] GitHub download attempt ' + attempt + ' failed (' + (err.name === 'TimeoutError' ? 'time limit' : err.message) + '); retrying.');
      await sleep(5000 * attempt);
    }
  }
  if (last?.final) throw last;
  const why = last?.name === 'TimeoutError' ? 'it took longer than ' + Math.round(DOWNLOAD_MS / 60000) + ' minutes (CI_DOWNLOAD_TIMEOUT_SECONDS)'
    : /terminated|reset|socket|network|fetch failed/i.test(String(last?.message)) ? 'the connection to GitHub was cut during the download' : String(last?.message || 'unknown error');
  throw Object.assign(new Error('Could not download the code from GitHub after ' + DOWNLOAD_TRIES + ' tries: ' + why + '. Try again later.'), { statusCode: 502 });
}

// Download the commit and unpack it into $HOME/tnscans/<runId>/src on the scanner host (GitHub: archive; GitLab: git).
async function checkout(repository, sha, runId, opts = {}) {
  if (isGitLab(repository)) return gitlabCheckout(repository, sha, runId, opts);
  if (isGit(repository)) return otherGit().checkout(repository, sha, runId, opts);
  const dir = runner.workDir(runId);
  const archive = path.join(dir, 'source.tar.gz');
  const bytes = await downloadGithubArchive(repository, sha, archive);
  const buf = { length: bytes }; // size only (the archive is on disk)
  const src = '$HOME/tnscans/' + runId + '/src';
  const r = await runner.runScript(dir, 'checkout',
    'set -e\nrm -rf "$HOME/tnscans/' + runId + '"\nmkdir -p "' + src + '"\n' +
    'tar -xzf ' + runner.q(runner.hostPath(archive)) + ' --strip-components=1 -C "' + src + '" --no-same-owner\n' +
    'chmod -R a-w "' + src + '"\n' + // read-only checkout
    'echo "files=$(find "' + src + '" -type f | wc -l)"', 10 * 60 * 1000);
  try { fs.unlinkSync(archive); } catch {}
  if (r.code !== 0) throw new Error('Could not unpack the code on the scanner host: ' + (r.stderr || r.stdout).slice(0, 300));
  return { files: Number((r.stdout.match(/files=(\d+)/) || [])[1] || 0), bytes: buf.length };
}

// ---- Changed-files scan (requirement 2.5: changed-file scans, commit comparison) ----
// The files changed between a base (branch or commit) and the scanned commit, from the provider's compare API.
// Deleted files are left out (nothing to scan). Returns {files, base, truncated}.
async function changedFiles(repository, base, sha, opts = {}) {
  if (isGit(repository)) return otherGit().changedFiles(repository, base, sha, opts);
  if (isGitLab(repository)) {
    const enc = encodeURIComponent(String(repository.repo_full_name));
    const res = await fetch(gitlab.baseUrl(repository) + '/api/v4/projects/' + enc + '/repository/compare?from=' + encodeURIComponent(base) + '&to=' + encodeURIComponent(sha) + '&straight=false',
      { headers: { Accept: 'application/json', ...(gitlab.tokenFor(repository) ? { 'PRIVATE-TOKEN': gitlab.tokenFor(repository) } : {}) } });
    if (!res.ok) throw Object.assign(new Error('Could not compare with ' + base + ' on GitLab (' + res.status + '). Check the base branch or commit.'), { statusCode: 400 });
    const d = await res.json();
    return { files: (d.diffs || []).filter((x) => !x.deleted_file).map((x) => x.new_path).filter(Boolean), base, truncated: Boolean(d.compare_timeout) };
  }
  const { owner, repo } = repoParts(repository.repo_full_name);
  const d = await github(repository, '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/compare/' + encodeURIComponent(base) + '...' + encodeURIComponent(sha) + '?per_page=300')
    .catch((e) => { throw Object.assign(new Error('Could not compare with ' + base + ' on GitHub: ' + String(e.message).replace(/\.$/, '') + '. Check the base branch or commit.'), { statusCode: 400 }); });
  const files = (d.files || []).filter((x) => x.status !== 'removed').map((x) => x.filename).filter(Boolean);
  // GitHub lists at most 300 files in a comparison.
  return { files, base, truncated: (d.files || []).length >= 300 };
}
// The base of a pull request / merge request (for "only changed files" without a chosen base).
async function pullRequestBase(repository, number) {
  if (isGit(repository)) return otherGit().pullRequestBase(repository, number);
  if (isGitLab(repository)) {
    const enc = encodeURIComponent(String(repository.repo_full_name));
    const res = await fetch(gitlab.baseUrl(repository) + '/api/v4/projects/' + enc + '/merge_requests/' + encodeURIComponent(number),
      { headers: { Accept: 'application/json', ...(gitlab.tokenFor(repository) ? { 'PRIVATE-TOKEN': gitlab.tokenFor(repository) } : {}) } });
    if (!res.ok) throw new Error('Could not read the merge request (' + res.status + ').');
    const mr = await res.json();
    return mr.diff_refs?.base_sha || mr.target_branch;
  }
  const { owner, repo } = repoParts(repository.repo_full_name);
  const pr = await github(repository, '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/pulls/' + encodeURIComponent(number));
  return pr.base?.sha || pr.base?.ref;
}
// Keep only the changed files in the checked-out code (the scanners then scan only those).
async function keepOnly(runId, files) {
  const dir = runner.workDir(runId);
  const list = path.join(dir, 'changed.list');
  fs.writeFileSync(list, files.map((f) => String(f).replace(/^\/+/, '')).filter((f) => f && !f.includes('..')).join('\n') + '\n', 'utf8');
  const r = await runner.runScript(dir, 'keep-changed',
    'set -e\ncd "$HOME/tnscans/' + runId + '/src"\nchmod -R u+w .\n' +
    'find . -type f | sed "s#^\\./##" | sort > ../all.list\nsort -u ' + runner.q(runner.hostPath(list)) + ' > ../keep.list\n' +
    'comm -23 ../all.list ../keep.list | while IFS= read -r f; do rm -f -- "$f"; done\n' +
    'find . -type d -empty -delete\nchmod -R a-w .\necho "files=$(find . -type f | wc -l)"', 5 * 60 * 1000);
  if (r.code !== 0) throw new Error('Could not keep only the changed files: ' + (r.stderr || r.stdout).slice(0, 300));
  return Number((r.stdout.match(/files=(\d+)/) || [])[1] || 0);
}

// ---- Git history for the secrets check (requirement 2.4: "Git history, when enabled") ----
// Fetches the last N commits (read-only, bare, no working files) into $HOME/tnscans/<runId>/history.
// The token goes to git only as an environment variable (auth header), never in a command, file or log.
const HISTORY_MAX = Math.max(10, Math.min(Number(process.env.CI_GIT_HISTORY_MAX_COMMITS || 500), 5000));
async function fetchHistory(repository, sha, runId, opts = {}) {
  const dir = runner.workDir(runId);
  const depth = Math.max(1, Math.min(Number(opts.depth || 200), HISTORY_MAX));
  let url, ref = sha, secretEnv = null;
  if (isGit(repository)) {
    // Other Git server: the branch is fetched (not every server allows fetching a commit by its id).
    url = otherGit().cloneUrl(repository);
    if (opts.type === 'BRANCH' && opts.target) ref = 'refs/heads/' + opts.target;
    secretEnv = otherGit().authEnv(otherGit().tokenFor(repository));
  } else if (isGitLab(repository)) {
    url = gitlab.baseUrl(repository) + '/' + String(repository.repo_full_name) + '.git';
    if (opts.type === 'PULL_REQUEST') ref = 'refs/merge-requests/' + String(opts.target).replace(/\D/g, '') + '/head';
    const token = gitlab.tokenFor(repository);
    if (token) secretEnv = { TN_GIT_AUTH: 'Authorization: Basic ' + Buffer.from('oauth2:' + token).toString('base64') };
  } else {
    url = 'https://github.com/' + String(repository.repo_full_name) + '.git';
    if (opts.type === 'PULL_REQUEST') ref = 'refs/pull/' + String(opts.target).replace(/\D/g, '') + '/head';
    const token = require('../sourceAwareService').tokenFor(repository);
    if (token) secretEnv = { TN_GIT_AUTH: 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64') };
  }
  const r = await runner.runScript(dir, 'history',
    'set -e\nh="$HOME/tnscans/' + runId + '/history"\nrm -rf "$h"\nmkdir -p "$h"\ncd "$h"\ngit init -q --bare .\n' +
    'if [ -n "$TN_GIT_AUTH" ]; then export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="$TN_GIT_AUTH"; fi\n' +
    'export GIT_TERMINAL_PROMPT=0\n' +
    'git fetch -q --depth ' + depth + ' ' + runner.q(url) + ' ' + runner.q(ref) + '\n' +
    'git update-ref refs/heads/scan FETCH_HEAD\necho "commits=$(git rev-list --count scan)"', 15 * 60 * 1000, secretEnv);
  if (r.code !== 0) throw new Error('Could not get the git history: ' + (r.stderr || r.stdout).replace(/Authorization:[^\n]*/gi, '[hidden]').slice(0, 300));
  return { commits: Number((r.stdout.match(/commits=(\d+)/) || [])[1] || 0), depth };
}

// Always called after a scan (completed, failed or cancelled).
async function cleanup(runId) {
  const dir = runner.workDir(runId);
  await runner.runScript(dir, 'cleanup', 'chmod -R u+w "$HOME/tnscans/' + runId + '" 2>/dev/null; rm -rf "$HOME/tnscans/' + runId + '"', 2 * 60 * 1000).catch(() => {});
  runner.removeWorkDir(runId);
}

module.exports = { resolveCommit, checkout, cleanup, changedFiles, pullRequestBase, keepOnly, fetchHistory };
