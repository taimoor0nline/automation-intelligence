'use strict';
// Other Git server connector (requirement 2.5 "Configurable Git repositories"), next to GitHub (sourceAwareService.js) and
// GitLab (gitlabSource.js). Any Git server reachable over HTTPS: a company Git server, Gitea, Bitbucket Server,
// Azure DevOps … There is no provider API: everything uses the git tool on the scanner host.
//   • The repository is its clone address (repository_url, https://…).
//   • Access: a read-only token, or "user:token" for servers that need a user name. It goes to git only as an
//     environment variable (an Authorization header), never in a command line, file or log.
//   • Pull / merge requests are a feature of the hosting site, not of git, so they are not available here.
const crypto = require('crypto');
const runner = require('./codeIntelligence/runner');

const AUTH = 'if [ -n "$TN_GIT_AUTH" ]; then export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="$TN_GIT_AUTH"; fi\n'
  + 'export GIT_TERMINAL_PROMPT=0\n';

function cloneUrl(repository) { return String(repository?.repository_url || '').trim(); }
function tokenFor(repository) {
  if (repository?.access_token_encrypted) {
    try { return require('./credentialVault').decrypt(repository.access_token_encrypted); } catch { /* unreadable */ }
  }
  return '';
}
// "token" or "user:token" → the git auth header (Basic). A plain token is sent with the user name "git".
function authEnv(token) {
  if (!token) return null;
  const pair = token.includes(':') ? token : 'git:' + token;
  return { TN_GIT_AUTH: 'Authorization: Basic ' + Buffer.from(pair).toString('base64') };
}
const hide = (t) => String(t || '').replace(/Authorization:[^\n]*/gi, '[hidden]');
// A git error in plain words (never with the auth header).
function explain(r, what) {
  const t = hide(r.stderr || r.stdout);
  if (r.timedOut) return 'The Git server did not answer in time.';
  if (/Authentication failed|HTTP Basic|could not read Username|terminal prompts disabled|\b40[13]\b/i.test(t)) return 'The Git server did not accept the access: a private repository needs a token (or user:token) that can read it.';
  if (/not found|does not appear to be a git repository|\b404\b/i.test(t)) return 'No Git repository was found at this address.';
  if (/Could not resolve host|Failed to connect|Connection refused|timed out|SSL/i.test(t)) return 'The Git server could not be reached from the scanner (' + t.trim().split('\n').pop().slice(0, 120) + ').';
  if (/couldn't find remote ref|not our ref|no such remote ref/i.test(t)) return 'Not found in this repository: check the branch or commit.';
  return 'Git ' + what + ' failed: ' + t.trim().slice(0, 200);
}
// One git script in its own short-lived folder on the scanner host.
async function git(repository, name, body, timeoutMs, token = tokenFor(repository)) {
  const id = 'git-' + crypto.randomBytes(6).toString('hex');
  const dir = runner.workDir(id);
  try { return await runner.runScript(dir, name, AUTH + body, timeoutMs, authEnv(token)); } finally { runner.removeWorkDir(id); }
}
const tempRepo = (body) => 'set -e\nd=$(mktemp -d)\ntrap \'rm -rf "$d"\' EXIT\ncd "$d"\ngit init -q --bare .\n' + body;

// git ls-remote <address> [patterns] → [{sha, ref}]
async function lsRemote(repository, options, patterns, token) {
  const r = await git(repository, 'ls-remote', 'git ls-remote ' + options + ' ' + runner.q(cloneUrl(repository)) + (patterns ? ' ' + patterns : ''), 120000, token);
  if (r.code !== 0) throw Object.assign(new Error(explain(r, 'ls-remote')), { statusCode: 400 });
  return r.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => /^[0-9a-f]{40}$/.test(p[0] || '') && p[1]).map(([sha, ref]) => ({ sha, ref }));
}

async function listBranches(repository) {
  return (await lsRemote(repository, '--heads')).map((x) => x.ref.replace(/^refs\/heads\//, ''));
}
async function listPullRequests() { return []; }
// The 50 latest commits of a branch (fetched without file contents where the server allows it).
async function listCommits(repository, branch) {
  const ref = 'refs/heads/' + String(branch || repository.default_branch || 'main');
  const url = runner.q(cloneUrl(repository));
  const r = await git(repository, 'commits', tempRepo(
    '{ git fetch -q --depth 50 --filter=blob:none ' + url + ' ' + runner.q(ref) + ' 2>/dev/null || git fetch -q --depth 50 ' + url + ' ' + runner.q(ref) + '; }\n'
    + 'git log -50 --format="%H%x09%cI%x09%s" FETCH_HEAD'), 5 * 60 * 1000);
  if (r.code !== 0) throw Object.assign(new Error(explain(r, 'commit list')), { statusCode: 400 });
  return r.stdout.split('\n').map((l) => l.split('\t')).filter((p) => /^[0-9a-f]{40}$/.test(p[0] || ''))
    .map(([sha, date, ...msg]) => ({ id: sha, sha, message: msg.join('\t').trim(), date: date || null }));
}
// A token is checked by reading the repository's branches with it before it is saved.
async function checkToken(repository, token) {
  await lsRemote(repository, '--heads', null, token);
}
// Branch → its latest commit; commit → its full id (a short id is looked up among the latest commits).
async function resolveCommit(repository, type, target) {
  const name = String(target || '').trim();
  if (type === 'PULL_REQUEST') throw Object.assign(new Error('Pull requests are not available for repositories on other Git servers. Scan the branch instead.'), { statusCode: 400 });
  if (type === 'COMMIT') {
    if (/^[0-9a-f]{40}$/i.test(name)) return { sha: name.toLowerCase(), label: 'Commit ' + name.slice(0, 7).toLowerCase() };
    const hit = /^[0-9a-f]{4,39}$/i.test(name) ? (await listCommits(repository)).find((c) => c.sha.startsWith(name.toLowerCase())) : null;
    if (hit) return { sha: hit.sha, label: 'Commit ' + hit.sha.slice(0, 7) };
    throw Object.assign(new Error("Commit '" + name + "' was not found among the latest commits of " + (repository.default_branch || 'main') + '. Pick it from the list or use the full commit id.'), { statusCode: 400 });
  }
  const rows = await lsRemote(repository, '--heads', runner.q('refs/heads/' + name));
  const hit = rows.find((x) => x.ref === 'refs/heads/' + name);
  if (!hit) throw Object.assign(new Error("Branch '" + name + "' was not found in " + repository.repo_full_name + '. Pick it from the list (this repository may use "master" or another name).'), { statusCode: 400 });
  return { sha: hit.sha, label: 'Branch ' + name + ' @ ' + hit.sha.slice(0, 7) };
}
// Download exactly one commit (read-only, no history) into $HOME/tnscans/<runId>/src. Some servers do not allow
// fetching a commit by its id; then the branch (or the default branch) is fetched and the commit taken from it.
async function checkout(repository, sha, runId, opts = {}) {
  const dir = runner.workDir(runId);
  const src = '$HOME/tnscans/' + runId + '/src', url = runner.q(cloneUrl(repository));
  const branch = 'refs/heads/' + String(opts.type === 'BRANCH' && opts.target ? opts.target : repository.default_branch || 'main');
  const r = await runner.runScript(dir, 'checkout',
    'set -e\nrm -rf "$HOME/tnscans/' + runId + '"\nmkdir -p "' + src + '"\ncd "' + src + '"\ngit init -q .\n' + AUTH
    + 'if ! git fetch -q --depth 1 ' + url + ' ' + runner.q(sha) + ' 2>/dev/null; then git fetch -q --depth 500 ' + url + ' ' + runner.q(branch) + '; fi\n'
    + 'git -c advice.detachedHead=false checkout -q ' + runner.q(sha) + '\n'
    + 'echo "head=$(git rev-parse HEAD)"\n'
    + 'rm -rf .git\n' // only the files of this commit are scanned
    + 'chmod -R a-w .\n' // read-only checkout
    + 'echo "files=$(find . -type f | wc -l)"', 10 * 60 * 1000, authEnv(tokenFor(repository)));
  if (r.code !== 0) throw new Error('Could not get the code from the Git server: ' + explain(r, 'download'));
  const head = (r.stdout.match(/head=([0-9a-f]{40})/) || [])[1];
  if (head && sha && head !== sha) throw new Error('The Git server returned a different commit than requested.');
  return { files: Number((r.stdout.match(/files=(\d+)/) || [])[1] || 0), bytes: 0, head };
}
// Files changed between a base (branch or commit) and the scanned commit (like GitHub's base...head comparison).
async function changedFiles(repository, base, sha, opts = {}) {
  const url = runner.q(cloneUrl(repository));
  const ref = (v) => (/^[0-9a-f]{40}$/i.test(v) ? v : 'refs/heads/' + v);
  const target = opts.type === 'BRANCH' && opts.target ? ref(String(opts.target)) : sha;
  const specs = runner.q(ref(String(base)) + ':refs/tn/base') + ' ' + runner.q(target + ':refs/tn/target');
  const r = await git(repository, 'compare', tempRepo(
    '{ git fetch -q --filter=blob:none ' + url + ' ' + specs + ' 2>/dev/null || git fetch -q ' + url + ' ' + specs + '; }\n'
    + 'git diff --name-only --diff-filter=d refs/tn/base...' + runner.q(sha)), 15 * 60 * 1000);
  if (r.code !== 0) throw Object.assign(new Error('Could not compare with ' + base + ' on the Git server: ' + explain(r, 'compare')), { statusCode: 400 });
  return { files: r.stdout.split('\n').map((l) => l.trim()).filter(Boolean), base, truncated: false };
}
async function pullRequestBase() {
  throw Object.assign(new Error('Pull requests are not available for repositories on other Git servers.'), { statusCode: 400 });
}
// The address shown as a link: the clone address without ".git".
function webUrl(repository) { return cloneUrl(repository).replace(/\.git$/i, ''); }
// "https://git.company.com/team/app.git" → checked address + display name "git.company.com/team/app".
function parseCloneUrl(value) {
  let u; try { u = new URL(String(value || '').trim()); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) {
    throw Object.assign(new Error('Repository address must be an https:// clone address without a user name or password, e.g. https://git.yourcompany.com/team/app.git.'), { statusCode: 400 });
  }
  const path = u.pathname.replace(/\/+$/, '');
  if (!/^(\/[^/\s]+)+$/.test(path) || path.includes('..')) throw Object.assign(new Error('Repository address must include the repository path, e.g. https://git.yourcompany.com/team/app.git.'), { statusCode: 400 });
  return { url: u.origin + path, name: u.host + path.replace(/\.git$/i, ''), origin: u.origin };
}

module.exports = { listBranches, listPullRequests, listCommits, checkToken, resolveCommit, checkout, changedFiles, pullRequestBase, webUrl, parseCloneUrl, cloneUrl, tokenFor, authEnv };
