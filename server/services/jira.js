'use strict';
// Jira Cloud connection for a project.
//  Phase 1: import Jira stories as TestNexus stories; Sync copies later text changes from Jira.
//  Phase 3: a task can carry a Jira issue key. Sync: issue Done in Jira → task Ready for retest;
//           the retest result (passed / still failing) is written back to the Jira issue as a comment.
// Only Jira Cloud sites (https://<name>.atlassian.net). The API token is stored encrypted and never returned.
const db = require('../db');
const vault = require('./credentialVault');

const fail = (code, message) => Object.assign(new Error(message), { statusCode: code });
const s = (v, n = 4000) => String(v ?? '').trim().slice(0, n);
const TIMEOUT_MS = 20000;
const MAX_IMPORT = 50;
// Replaced in tests to answer without a real Jira.
const http = { fetch: (...a) => fetch(...a) };

// ── Connection values ─────────────────────────────────────────────────────────────────────────────────────────────
function siteOf(v) {
  let x = s(v, 300).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!x) throw fail(400, 'Enter the Jira site, for example yourcompany.atlassian.net.');
  if (!x.includes('.')) x += '.atlassian.net';
  if (!/^[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/.test(x)) throw fail(400, 'The Jira site must be a Jira Cloud address like yourcompany.atlassian.net.');
  return 'https://' + x;
}
// One or more Jira spaces (project keys), e.g. "KAN, TNT" → "KAN,TNT". Up to 5.
function keyOf(v) {
  const list = [...new Set(s(v, 120).toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if (!list.length || list.some((k) => !/^[A-Z][A-Z0-9_]{1,19}$/.test(k))) throw fail(400, 'Enter the Jira project key, for example DEMO (several: KAN, TNT).');
  if (list.length > 5) throw fail(400, 'Enter at most 5 Jira project keys.');
  return list.join(',');
}
const keysOf = (stored) => String(stored || '').split(',').filter(Boolean);
function issueKeyOf(v) {
  const k = s(v, 40).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/.test(k)) throw fail(400, 'Enter a Jira issue key like DEMO-12.');
  return k;
}
function emailOf(v) {
  const e = s(v, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw fail(400, 'Enter the email of the Jira user.');
  return e;
}
// One or more work types that count as stories, e.g. "Story, Task" → "Story,Task". Up to 5.
// Epics (groups of stories) and bugs (TestNexus makes its own tasks for failures) are not imported as stories.
const NOT_STORY_TYPES = new Set(['epic', 'bug']);
function issueTypeOf(v) {
  const list = [...new Set(s(v, 200).replace(/["\\]/g, '').split(/\s*[,;]\s*/).map((x) => x.trim().slice(0, 60)).filter(Boolean))];
  if (list.length > 5) throw fail(400, 'Enter at most 5 story types.');
  const not = list.filter((x) => NOT_STORY_TYPES.has(x.toLowerCase()));
  if (not.length) throw fail(400, not.join(' and ') + ' cannot be imported as stories. Choose Story or Task.');
  return (list.length ? list : ['Story']).join(',');
}
const typesOf = (stored) => String(stored || 'Story').split(',').filter(Boolean);
// Work types of one space: its own setting (Jira tab -> row Edit), else the connection's.
const spaceTypes = (conn, key) => typesOf(conn?.spaces?.[key]?.types || conn?.issueType);
const browseUrl = (site, key) => site + '/browse/' + encodeURIComponent(key);

// ── Jira calls ────────────────────────────────────────────────────────────────────────────────────────────────────
async function call(conn, method, path, body) {
  const auth = Buffer.from(conn.email + ':' + conn.token).toString('base64');
  let res;
  try {
    res = await http.fetch(conn.site + path, {
      method,
      headers: { Authorization: 'Basic ' + auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw fail(502, e?.name === 'TimeoutError' ? 'Jira did not answer in time. Try again.' : 'Jira could not be reached. Check the site address and the internet connection.');
  }
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.ok) return data;
  if (res.status === 401) throw fail(400, 'Jira did not accept the email or API token.');
  if (res.status === 403) throw fail(400, 'This Jira user is not allowed to do this. Check the user\'s access to the project.');
  if (res.status === 404) throw fail(404, 'Not found in Jira.');
  if (res.status === 429) throw fail(429, 'Jira is busy (too many requests). Try again in a minute.');
  const msg = [...(data?.errorMessages || []), ...Object.values(data?.errors || {})].filter(Boolean).join(' ').slice(0, 300);
  throw fail(502, 'Jira answered with an error' + (msg ? ': ' + msg : ' (' + res.status + ').'));
}

// Jira descriptions are rich text (Atlassian Document Format): turn them into plain text with lines and bullets.
function adfText(node, depth = 0) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const kids = (list, sep = '') => (list || []).map((n) => adfText(n, depth)).join(sep);
  switch (node.type) {
    case 'doc': return kids(node.content, '\n').replace(/\n{3,}/g, '\n\n').trim();
    case 'text': return node.text || '';
    case 'hardBreak': return '\n';
    case 'paragraph': case 'heading': return kids(node.content);
    case 'bulletList': return (node.content || []).map((li) => '  '.repeat(depth) + '- ' + adfText(li, depth + 1)).join('\n');
    case 'orderedList': return (node.content || []).map((li, i) => '  '.repeat(depth) + (i + 1) + '. ' + adfText(li, depth + 1)).join('\n');
    case 'listItem': return (node.content || []).map((n) => adfText(n, depth)).join('\n');
    case 'codeBlock': case 'blockquote': case 'panel': case 'expand': return kids(node.content, '\n');
    case 'mention': return node.attrs?.text || '';
    case 'emoji': return node.attrs?.text || node.attrs?.shortName || '';
    case 'inlineCard': case 'blockCard': return node.attrs?.url || '';
    case 'rule': return '---';
    case 'table': return (node.content || []).map((row) => (row.content || []).map((c) => adfText(c, depth)).join(' | ')).join('\n');
    default: return kids(node.content, node.content?.some((n) => n.type === 'paragraph') ? '\n' : '');
  }
}
// A plain-text comment in Jira's format.
const adfDoc = (text) => ({ type: 'doc', version: 1, content: String(text).split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) });

// The story text and its acceptance criteria. Acceptance criteria are the lines after an "Acceptance criteria" heading.
function splitDescription(text) {
  const lines = String(text || '').split('\n');
  const at = lines.findIndex((l) => /^\s*#*\s*\**\s*acceptance\s+criteria\s*\**\s*:?\s*\**\s*$/i.test(l) || /^\s*acceptance\s+criteria\s*:/i.test(l));
  if (at < 0) return { story: text.trim(), criteria: '' };
  const inline = lines[at].replace(/^\s*acceptance\s+criteria\s*:?/i, '').replace(/[*#]/g, '').trim();
  return { story: lines.slice(0, at).join('\n').trim(), criteria: [inline, ...lines.slice(at + 1)].join('\n').trim() };
}
const PRIORITY = { HIGHEST: 'CRITICAL', BLOCKER: 'CRITICAL', CRITICAL: 'CRITICAL', HIGH: 'HIGH', MAJOR: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW', LOWEST: 'LOW', MINOR: 'LOW', TRIVIAL: 'LOW' };
const FIELDS = 'summary,description,priority,status,updated,issuetype,labels';
// Jira labels → how the story is tested in TestNexus. Any capitals, spaces, "-" or "_" (API, api, Api, api-testing,
// Security, SECURITY_TEST …). Labels of two different kinds on one story decide nothing (the AI or the person does).
const LABEL_KIND = { api: 'API', apitest: 'API', apitests: 'API', apitesting: 'API', restapi: 'API',
  security: 'SECURITY', securitytest: 'SECURITY', securitytests: 'SECURITY', securitytesting: 'SECURITY',
  functional: 'FUNCTIONAL', functionaltest: 'FUNCTIONAL', functionaltesting: 'FUNCTIONAL', website: 'FUNCTIONAL', web: 'FUNCTIONAL', ui: 'FUNCTIONAL' };
const STORY_KINDS = ['FUNCTIONAL', 'API', 'SECURITY'];
function labelKind(labels) {
  const kinds = [...new Set((labels || []).map((l) => LABEL_KIND[String(l).toLowerCase().replace(/[^a-z0-9]/g, '')]).filter(Boolean))];
  return kinds.length === 1 ? kinds[0] : null;
}
// One Jira issue as TestNexus story fields.
function storyFields(issue) {
  const f = issue.fields || {};
  const { story, criteria } = splitDescription(adfText(f.description));
  return {
    key: issue.key,
    id: String(issue.id || ''),
    title: s(f.summary, 250) || issue.key,
    story: s(story || f.summary || issue.key, 12000),
    criteria: s(criteria, 8000) || null,
    priority: PRIORITY[String(f.priority?.name || '').toUpperCase()] || 'MEDIUM',
    status: s(f.status?.name, 80) || null,
    done: f.status?.statusCategory?.key === 'done',
    type: s(f.issuetype?.name, 60) || null,
    updated: f.updated ? new Date(f.updated) : null,
    labels: (Array.isArray(f.labels) ? f.labels : []).map((l) => s(l, 60)).filter(Boolean).slice(0, 20),
    labelKind: labelKind(f.labels),
  };
}

// ── Saved connection ──────────────────────────────────────────────────────────────────────────────────────────────
async function connectionRow(projectId) {
  return (await db.query('select c.*,cu.display_name created_by_name,uu.display_name updated_by_name from jira_connections c left join users cu on cu.id=c.created_by left join users uu on uu.id=c.updated_by where c.project_id=$1', [projectId])).rows[0] || null;
}
async function connectionFor(projectId) {
  const row = await connectionRow(projectId);
  if (!row) throw fail(409, 'Jira is not connected for this project. A project manager can connect it in the Jira tab.');
  let token;
  try { token = vault.decrypt(row.api_token_encrypted); } catch { throw fail(409, 'The saved Jira API token cannot be read. Enter it again in the Jira tab.'); }
  return { site: row.site_url, email: row.email, token, projectKey: row.project_key, issueType: row.issue_type, spaces: row.space_settings || {}, row };
}
// Form values → a connection to try. An empty token keeps the saved one.
// Only the login part (site, email, token): used to load the spaces before any is chosen.
async function draftLogin(projectId, b) {
  const conn = { site: siteOf(b?.siteUrl), email: emailOf(b?.email), token: s(b?.apiToken, 2000) };
  if (!conn.token) {
    const row = await connectionRow(projectId);
    // The saved token is only reused for the same site and user, never sent to a different one.
    if (!row || row.site_url !== conn.site || row.email.toLowerCase() !== conn.email.toLowerCase()) throw fail(400, 'Enter the Jira API token.');
    try { conn.token = vault.decrypt(row.api_token_encrypted); } catch { throw fail(400, 'Enter the Jira API token again.'); }
  }
  return conn;
}
async function draft(projectId, b) {
  return { ...(await draftLogin(projectId, b)), projectKey: keyOf(b?.projectKey), issueType: issueTypeOf(b?.issueType) };
}
// Every Jira space this user can see, with its work types (sub-tasks, epics and bugs left out: not stories to test).
async function spaces(projectId, body) {
  const conn = await draftLogin(projectId, body);
  try { await call(conn, 'GET', '/rest/api/3/myself'); } catch (e) {
    if (e.statusCode === 404) throw fail(400, 'Jira site ' + conn.site.replace('https://', '') + ' was not found. Check the address.');
    throw e;
  }
  const out = [];
  for (let startAt = 0, page = 0; page < 10; page++) {
    const data = await call(conn, 'GET', '/rest/api/3/project/search?' + new URLSearchParams({ expand: 'issueTypes', maxResults: '50', startAt: String(startAt) }));
    for (const p of data?.values || []) {
      const types = [...new Set((p.issueTypes || []).filter((t) => t?.name && !t.subtask && t.hierarchyLevel !== -1 && !NOT_STORY_TYPES.has(String(t.name).toLowerCase())).map((t) => t.name))];
      out.push({ key: p.key, name: p.name || p.key, kind: p.projectTypeKey || null, types });
    }
    if (data?.isLast !== false || !(data?.values || []).length) break;
    startAt += data.values.length;
  }
  if (!out.length) throw fail(400, 'This Jira user cannot see any space. Ask the Jira admin to give the user access to the project.');
  return { spaces: out.sort((a, b) => a.name.localeCompare(b.name)) };
}
// Checks the login and the project. Returns what was found, for the message on screen.
async function check(conn) {
  let me;
  try { me = await call(conn, 'GET', '/rest/api/3/myself'); } catch (e) {
    if (e.statusCode === 404) throw fail(400, 'Jira site ' + conn.site.replace('https://', '') + ' was not found. Check the address.');
    throw e;
  }
  // Every space must exist. A space's own work types (row Edit) must all be used in that space.
  // The connection's shared types (spaces without their own) each need to be used in at least one of those spaces.
  const names = [], shared = new Set(), sharedKeys = [], spaceNames = {};
  for (const key of keysOf(conn.projectKey)) {
    let project;
    try { project = await call(conn, 'GET', '/rest/api/3/project/' + encodeURIComponent(key)); } catch (e) {
      if (e.statusCode === 404) throw fail(400, 'Jira project ' + key + ' was not found, or this user cannot see it.');
      throw e;
    }
    names.push((project?.name || key) + ' (' + key + ')');
    spaceNames[key] = s(project?.name || key, 200);
    const types = new Set((project?.issueTypes || []).map((t) => String(t?.name || '').toLowerCase()).filter(Boolean));
    const nice = () => [...types].map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(', ');
    if (conn?.spaces?.[key]?.types) {
      const missing = types.size ? spaceTypes(conn, key).filter((t) => !types.has(t.toLowerCase())) : [];
      if (missing.length) throw fail(400, 'Story type ' + missing.join(', ') + ' is not used in ' + key + '. Its work types are: ' + nice() + '.');
    } else { sharedKeys.push({ key, nice }); for (const t of types) shared.add(t); }
  }
  if (sharedKeys.length && shared.size) {
    const missing = typesOf(conn.issueType).filter((t) => !shared.has(t.toLowerCase()));
    if (missing.length) throw fail(400, 'Story type ' + missing.join(', ') + ' is not used in ' + sharedKeys.map((x) => x.key).join(', ') + '. Its work types are: ' + [...shared].map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(', ') + '.');
  }
  return { user: me?.displayName || conn.email, project: names.join(', '), spaceNames };
}
async function test(projectId, body) { const r = await check(await draft(projectId, body)); delete r.spaceNames; return r; }

async function save(projectId, userId, body) {
  const conn = await draft(projectId, body);
  const old = await connectionRow(projectId);
  // Spaces that stay keep their own settings; removed spaces drop theirs.
  const keep = Object.fromEntries(Object.entries(old?.space_settings || {}).filter(([k]) => keysOf(conn.projectKey).includes(k)));
  conn.spaces = keep;
  const found = await check(conn);
  const who = userId ? (await db.query('select display_name from users where id=$1', [userId])).rows[0]?.display_name || null : null;
  const now = new Date().toISOString();
  for (const [k, name] of Object.entries(found.spaceNames || {})) {
    // A space added now gets its own Created date; spaces that were there keep theirs.
    const added = !keysOf(old?.project_key).includes(k);
    keep[k] = { ...(keep[k] || {}), name, ...(added ? { addedAt: now, addedByName: who } : {}) };
  }
  delete found.spaceNames;
  const existed = !!old;
  await db.query(`insert into jira_connections(project_id,site_url,email,api_token_encrypted,project_key,issue_type,created_by,updated_by,space_settings)
    values($1,$2,$3,$4,$5,$6,$7,$7,$8::jsonb)
    on conflict(project_id) do update set site_url=excluded.site_url,email=excluded.email,api_token_encrypted=excluded.api_token_encrypted,
      project_key=excluded.project_key,issue_type=excluded.issue_type,space_settings=excluded.space_settings,updated_by=excluded.updated_by,updated_at=now(),last_sync_error=null`,
  [projectId, conn.site, conn.email, vault.encrypt(conn.token), conn.projectKey, conn.issueType, userId, JSON.stringify(keep)]);
  await audit(projectId, userId, existed ? 'JIRA_UPDATED' : 'JIRA_CONNECTED', { site: conn.site, projectKey: conn.projectKey });
  return found;
}
async function remove(projectId, userId) {
  const r = await db.query('delete from jira_connections where project_id=$1 returning site_url,project_key', [projectId]);
  if (!r.rowCount) throw fail(404, 'Jira is not connected.');
  await audit(projectId, userId, 'JIRA_DISCONNECTED', { site: r.rows[0].site_url, projectKey: r.rows[0].project_key });
}
function audit(projectId, userId, type, meta, storyId = null) {
  return db.query('insert into project_audit_events(project_id,story_id,actor_id,event_type,metadata) values($1,$2,$3,$4,$5::jsonb)', [projectId, storyId, userId || null, type, JSON.stringify(meta || {})]).catch(() => {});
}

// What the screen needs: the connection (no token) and which stories / tasks are linked to Jira.
async function status(projectId) {
  const row = await connectionRow(projectId);
  const [stories, tasks] = await Promise.all([
    db.query('select story_id,issue_key,jira_status,synced_at,changed_at from jira_story_links where project_id=$1', [projectId]),
    db.query('select work_item_id,issue_key,jira_status,jira_done,checked_at from jira_task_links where project_id=$1', [projectId]),
  ]);
  const site = row?.site_url || null;
  return {
    connection: row ? { siteUrl: site, email: row.email, projectKey: row.project_key, issueType: row.issue_type, spaces: row.space_settings || {}, lastSyncAt: row.last_sync_at, lastSyncError: row.last_sync_error, createdAt: row.created_at, createdByName: row.created_by_name, updatedAt: row.updated_at, updatedByName: row.updated_by_name } : null,
    stories: Object.fromEntries(stories.rows.map((x) => [x.story_id, { key: x.issue_key, url: site ? browseUrl(site, x.issue_key) : null, status: x.jira_status, syncedAt: x.synced_at, changedAt: x.changed_at }])),
    tasks: Object.fromEntries(tasks.rows.map((x) => [x.work_item_id, { key: x.issue_key, url: site ? browseUrl(site, x.issue_key) : null, status: x.jira_status, done: x.jira_done, checkedAt: x.checked_at }])),
  };
}

// ── Phase 1: stories ──────────────────────────────────────────────────────────────────────────────────────────────
const jqlText = (v) => '"' + String(v).replace(/[\\"]/g, ' ').trim() + '"';
// Jira stories of the connected project to pick from. filter: ALL | OPEN (not done) | SPRINT (open sprints).
// space: one connected space key (e.g. TNT) to list only its stories; empty = all connected spaces.
async function issues(projectId, { filter, q, space } = {}) {
  const conn = await connectionFor(projectId);
  const keys = keysOf(conn.projectKey);
  const one = s(space, 20).toUpperCase();
  if (one && !keys.includes(one)) throw fail(400, 'Space ' + one + ' is not connected to this project.');
  const bySpace = (one ? [one] : keys).map((k) => '(project = ' + jqlText(k) + ' AND issuetype in (' + spaceTypes(conn, k).map(jqlText).join(',') + '))');
  const parts = ['(' + bySpace.join(' OR ') + ')'];
  if (filter === 'OPEN') parts.push('statusCategory != Done');
  if (filter === 'SPRINT') parts.push('sprint in openSprints()');
  const text = s(q, 100);
  if (text) parts.push(/^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/i.test(text) ? 'key = ' + jqlText(text.toUpperCase()) : 'text ~ ' + jqlText(text));
  const jql = parts.join(' AND ') + ' ORDER BY created DESC';
  const out = [];
  let token = null;
  for (let page = 0; page < 4; page++) {
    const qs = new URLSearchParams({ jql, fields: FIELDS, maxResults: '50' });
    if (token) qs.set('nextPageToken', token);
    let data;
    try { data = await call(conn, 'GET', '/rest/api/3/search/jql?' + qs); } catch (e) {
      if (filter === 'SPRINT' && e.statusCode === 502) throw fail(400, 'This Jira project has no sprints. Choose "All stories" instead.');
      throw e;
    }
    out.push(...(data?.issues || []).map(storyFields));
    token = data?.nextPageToken;
    if (!token || data?.isLast) break;
  }
  const linked = new Map((await db.query('select issue_key,story_id from jira_story_links where project_id=$1', [projectId])).rows.map((x) => [x.issue_key, x.story_id]));
  return {
    projectKey: conn.projectKey,
    issues: out.map((x) => ({ key: x.key, url: browseUrl(conn.site, x.key), title: x.title, status: x.status, done: x.done, priority: x.priority, hasCriteria: !!x.criteria, updated: x.updated, storyId: linked.get(x.key) || null, labels: x.labels, labelKind: x.labelKind })),
  };
}
async function issue(conn, key, fields = FIELDS) {
  return call(conn, 'GET', '/rest/api/3/issue/' + encodeURIComponent(key) + '?fields=' + fields);
}

// Imports the chosen Jira stories. The text is read again from Jira here (not taken from the browser).
// types: { 'TNT-9': 'API', … } chosen in the popup ("Test as"); a story without a choice takes its Jira label's kind, else Website.
async function importStories(projectId, userId, keys, environmentId = null, types = {}) {
  const conn = await connectionFor(projectId);
  const list = [...new Set((Array.isArray(keys) ? keys : []).map((k) => s(k, 40).toUpperCase()).filter((k) => /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/.test(k)))];
  if (!list.length) throw fail(400, 'Choose at least one Jira story to import.');
  if (list.length > MAX_IMPORT) throw fail(400, 'Import at most ' + MAX_IMPORT + ' stories at a time.');
  if (environmentId) {
    const env = await db.query('select 1 from project_environments where id=$1 and project_id=$2 and is_active=true', [environmentId, projectId]);
    if (!env.rowCount) throw fail(400, 'Environment does not belong to project.');
  }
  const imported = [], skipped = [];
  for (const key of list) {
    const had = await db.query('select story_id from jira_story_links where project_id=$1 and issue_key=$2', [projectId, key]);
    if (had.rowCount) { skipped.push({ key, reason: 'Already imported' }); continue; }
    let x;
    try { x = storyFields(await issue(conn, key)); } catch (e) { skipped.push({ key, reason: e.statusCode === 404 ? 'Not found in Jira' : e.message }); continue; }
    const asked = String(types?.[key] || '').toUpperCase();
    const kind = STORY_KINDS.includes(asked) ? asked : x.labelKind || 'FUNCTIONAL';
    const story = await db.withTransaction(async (client) => {
      const r = await client.query(`insert into project_stories(project_id,environment_id,reference_no,title,story,acceptance_criteria,priority,created_by,updated_by,story_types)
        values($1,$2,$3,$4,$5,$6,$7,$8,$8,$9::text[]) returning id,reference_no,title`, [projectId, environmentId, x.key, x.title, x.story, x.criteria, x.priority, userId, [kind]]);
      await client.query(`insert into jira_story_links(story_id,project_id,issue_key,issue_id,jira_status,jira_updated_at) values($1,$2,$3,$4,$5,$6)`,
        [r.rows[0].id, projectId, x.key, x.id, x.status, x.updated]);
      await client.query("insert into project_audit_events(project_id,story_id,actor_id,event_type,metadata) values($1,$2,$3,'STORY_IMPORTED_FROM_JIRA',$4::jsonb)",
        [projectId, r.rows[0].id, userId, JSON.stringify({ issueKey: x.key, title: x.title, testAs: kind })]);
      return r.rows[0];
    });
    imported.push({ key, storyId: story.id, title: story.title, type: kind });
  }
  return { imported, skipped };
}

// Import popup: "Test as" for stories without a label. The text is read again from Jira (not taken from the browser)
// and the AI picks Website, API or Security for each. Returns { types: { key: { type, reason } }, error }.
async function suggestTypes(projectId, keys) {
  const conn = await connectionFor(projectId);
  const list = [...new Set((Array.isArray(keys) ? keys : []).map((k) => s(k, 40).toUpperCase()).filter((k) => /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/.test(k)))].slice(0, MAX_IMPORT);
  const stories = [];
  for (const key of list) {
    try { const x = storyFields(await issue(conn, key)); if (!x.labelKind) stories.push(x); } catch { /* left as Website */ }
  }
  if (!stories.length) return { types: {}, error: null };
  try { return { types: await require('./storyTypeSuggestService').suggestStoryTypes(stories), error: null }; }
  catch (e) { return { types: {}, error: 'AI could not suggest the type (' + e.message + '). Choose it by hand.' }; }
}

// Copies text changes from Jira into the imported stories (title, story, acceptance criteria, priority).
// keyLike: 'TNT-%' for one space, '%' for all.
async function syncStories(projectId, conn, userId, keyLike = '%') {
  const links = (await db.query(`select l.*,st.title,st.story,st.acceptance_criteria,st.priority from jira_story_links l join project_stories st on st.id=l.story_id where l.project_id=$1 and l.issue_key like $2`, [projectId, keyLike])).rows;
  let updated = 0, missing = 0;
  for (const l of links) {
    let x;
    try { x = storyFields(await issue(conn, l.issue_key)); } catch (e) {
      if (e.statusCode !== 404) throw e;
      missing++;
      await db.query("update jira_story_links set jira_status='Not found in Jira',synced_at=now() where story_id=$1", [l.story_id]);
      continue;
    }
    const changed = x.title !== l.title || x.story !== l.story || (x.criteria || null) !== (l.acceptance_criteria || null) || x.priority !== l.priority;
    const newer = !l.jira_updated_at || !x.updated || x.updated > new Date(l.jira_updated_at);
    if (changed && newer) {
      await db.withTransaction(async (client) => {
        await client.query('update project_stories set title=$1,story=$2,acceptance_criteria=$3,priority=$4,updated_by=$5,updated_at=now() where id=$6', [x.title, x.story, x.criteria, x.priority, userId || null, l.story_id]);
        await client.query('update jira_story_links set jira_status=$2,jira_updated_at=$3,synced_at=now(),changed_at=now() where story_id=$1', [l.story_id, x.status, x.updated]);
        await client.query("insert into project_audit_events(project_id,story_id,actor_id,event_type,metadata) values($1,$2,$3,'STORY_UPDATED_FROM_JIRA',$4::jsonb)",
          [projectId, l.story_id, userId || null, JSON.stringify({ issueKey: l.issue_key, fields: ['title', 'story', 'acceptance_criteria', 'priority'].filter((k, i) => [x.title !== l.title, x.story !== l.story, (x.criteria || null) !== (l.acceptance_criteria || null), x.priority !== l.priority][i]) })]);
      });
      updated++;
    } else {
      await db.query('update jira_story_links set jira_status=$2,jira_updated_at=coalesce($3,jira_updated_at),synced_at=now() where story_id=$1', [l.story_id, x.status, x.updated]);
    }
  }
  return { checked: links.length, updated, missing };
}

// ── Phase 3: tasks linked to Jira issues ─────────────────────────────────────────────────────────────────────────
const OPEN_FOR_DONE = ['PENDING', 'IN_PROGRESS', 'ON_HOLD'];
// Retest results that are written back to Jira.
const PASSED = ['VERIFIED_RETEST_PASSED', 'TEST_PASSED', 'SECURITY_FIXED', 'ACCESSIBILITY_FIXED', 'CODE_FIXED', 'SETUP_FIXED'];
const FAILED = ['TEST_FAILED_AGAIN', 'SECURITY_STILL_FOUND', 'ACCESSIBILITY_STILL_FOUND', 'CODE_STILL_FOUND'];
const taskNo = (n) => (n ? 'T-' + String(n).padStart(3, '0') : 'the task');

async function linkTask(taskId, userId, rawKey) {
  const t = (await db.query('select id,project_id,status,task_number from work_items where id=$1 and deleted_at is null', [taskId])).rows[0];
  if (!t) throw fail(404, 'Task not found.');
  const key = s(rawKey, 40);
  if (!key) {
    const d = await db.query('delete from jira_task_links where work_item_id=$1 returning issue_key', [taskId]);
    if (d.rowCount) await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_UNLINKED',$2,$3)", [taskId, userId, 'Unlinked from Jira issue ' + d.rows[0].issue_key + '.']);
    return { projectId: t.project_id, link: null };
  }
  const k = issueKeyOf(key);
  const conn = await connectionFor(t.project_id);
  let found;
  try { found = await issue(conn, k, 'status,summary'); } catch (e) {
    if (e.statusCode === 404) throw fail(400, 'Jira issue ' + k + ' was not found, or this Jira user cannot see it.');
    throw e;
  }
  const st = found?.fields?.status, done = st?.statusCategory?.key === 'done';
  const taken = await db.query('select w.task_number from jira_task_links l join work_items w on w.id=l.work_item_id where l.project_id=$1 and l.issue_key=$2 and l.work_item_id<>$3 and w.deleted_at is null limit 1', [t.project_id, k, taskId]);
  if (taken.rowCount) throw fail(409, k + ' is already linked to ' + taskNo(taken.rows[0].task_number) + '.');
  // jira_done starts as the issue's current state, so only a later change to Done moves the task.
  await db.query(`insert into jira_task_links(work_item_id,project_id,issue_key,jira_status,jira_done,reported_history_at,linked_by,checked_at) values($1,$2,$3,$4,$5,now(),$6,now())
    on conflict(work_item_id) do update set issue_key=excluded.issue_key,jira_status=excluded.jira_status,jira_done=excluded.jira_done,reported_history_at=now(),linked_by=excluded.linked_by,linked_at=now(),checked_at=now()`,
  [taskId, t.project_id, k, s(st?.name, 80) || null, done, userId]);
  await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_LINKED',$2,$3)", [taskId, userId, 'Linked to Jira issue ' + k + (found?.fields?.summary ? ' (' + s(found.fields.summary, 120) + ')' : '') + '.']);
  return { projectId: t.project_id, link: { key: k, url: browseUrl(conn.site, k), status: st?.name || null, done } };
}

// Moves a Done Jira issue back to an open status: a "To Do" kind of status first, else an "In Progress" kind.
// The issue's workflow decides which moves exist; when none fits, the issue stays as it is (said in the task history).
async function reopen(conn, l, why = 'Retest failed') {
  const now = await issue(conn, l.issue_key, 'status');
  if (now?.fields?.status?.statusCategory?.key !== 'done') return false;
  const list = (await call(conn, 'GET', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions'))?.transitions || [];
  // The Jira status follows the task: In progress → an "In Progress" kind of status first; Pending → a "To Do" kind first.
  const order = l.status === 'IN_PROGRESS' ? ['indeterminate', 'new'] : ['new', 'indeterminate'];
  const to = list.find((t) => t?.to?.statusCategory?.key === order[0]) || list.find((t) => t?.to?.statusCategory?.key === order[1]);
  if (!to) {
    await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_NOT_REOPENED',null,$2)", [l.work_item_id, 'Could not reopen Jira issue ' + l.issue_key + ': its workflow has no way back from Done. Reopen it in Jira.']);
    return false;
  }
  await call(conn, 'POST', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions', { transition: { id: to.id } });
  await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_REOPENED',null,$2)", [l.work_item_id, why + ': Jira issue ' + l.issue_key + ' reopened (' + s(to.to?.name || to.name, 80) + ').']);
  return true;
}

// Task Completed in TestNexus (by hand or after a passing retest) while its Jira issue is still open: move the issue to a
// Done status, with a comment. Once per completion; a person reopening the issue in Jira afterwards is left alone.
async function closeInJira(conn, l, ready = false) {
  const list = (await call(conn, 'GET', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions'))?.transitions || [];
  const to = list.find((t) => t?.to?.statusCategory?.key === 'done');
  if (!to) {
    await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_NOT_CLOSED',null,$2)", [l.work_item_id, 'Could not close Jira issue ' + l.issue_key + ': its workflow has no way to Done from here. Close it in Jira.']);
    return false;
  }
  await call(conn, 'POST', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions', { transition: { id: to.id } });
  await call(conn, 'POST', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/comment', { body: adfDoc(ready ? 'Fixed in TestNexus: ' + taskNo(l.task_number) + ' is Ready for retest. TestNexus retests it and writes the result here.' : 'Closed in TestNexus: ' + taskNo(l.task_number) + ' is Completed.') });
  await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_CLOSED',null,$2)", [l.work_item_id, (ready ? 'Task Ready for retest' : 'Task Completed') + ': Jira issue ' + l.issue_key + ' moved to ' + s(to.to?.name || to.name, 80) + '.']);
  return true;
}

async function syncTasks(projectId, conn, keyLike = '%') {
  const links = (await db.query(`select l.*,w.status,w.task_number,w.title from jira_task_links l join work_items w on w.id=l.work_item_id
    where l.project_id=$1 and w.deleted_at is null and l.issue_key like $2`, [projectId, keyLike])).rows;
  let ready = 0, commented = 0, missing = 0;
  for (const l of links) {
    // 1. Write the newest retest result since the last report back to Jira.
    const ev = (await db.query(`select event_type,comment,created_at::text at from work_item_history where work_item_id=$1 and created_at>coalesce((select reported_history_at from jira_task_links where work_item_id=$1),'-infinity'::timestamptz)
      and event_type = any($2::text[]) order by created_at desc limit 1`, [l.work_item_id, [...PASSED, ...FAILED]])).rows[0];
    if (ev) {
      const passed = PASSED.includes(ev.event_type);
      const text = (passed ? 'TestNexus retest: PASSED. Verified fixed.' : 'TestNexus retest: STILL FAILING. The problem was found again.')
        + '\n' + taskNo(l.task_number) + ' · ' + s(l.title, 200) + (ev.comment ? '\n' + s(ev.comment, 500) : '');
      try {
        await call(conn, 'POST', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/comment', { body: adfDoc(text) });
        await db.query('update jira_task_links set reported_history_at=$2::timestamptz where work_item_id=$1', [l.work_item_id, ev.at]);
        await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_COMMENTED',null,$2)", [l.work_item_id, 'Retest result written to Jira ' + l.issue_key + ': ' + (passed ? 'passed' : 'still failing') + '.']);
        commented++;
        // Still failing while the issue is Done in Jira: reopen it (back to a To Do status), so Jira does not show it as fixed.
        if (!passed) await reopen(conn, l);
      } catch (e) { if (e.statusCode !== 404) throw e; }
    }
    // 2. Read the issue's status: newly Done in Jira → the task is ready for retest.
    let found;
    try { found = await issue(conn, l.issue_key, 'status'); } catch (e) {
      if (e.statusCode !== 404) throw e;
      missing++;
      await db.query("update jira_task_links set jira_status='Not found in Jira',checked_at=now() where work_item_id=$1", [l.work_item_id]);
      continue;
    }
    let st = found?.fields?.status, done = st?.statusCategory?.key === 'done';
    // Task moved back to Pending / In progress in TestNexus after the issue was Done in Jira: not fixed, so reopen it.
    // (l.jira_done: it was already Done at the last sync, so a new Done from the developer is not undone here.)
    if (done && l.jira_done && ['PENDING', 'IN_PROGRESS'].includes(l.status)) {
      const back = (await db.query(`select 1 from work_item_history h where h.work_item_id=$1 and h.new_status = any($2::text[]) and h.event_type<>'JIRA_DONE'
          and h.created_at > (select max(created_at) from work_item_history where work_item_id=$1 and event_type in ('JIRA_DONE','JIRA_CLOSED'))
          and h.created_at > coalesce((select max(created_at) from work_item_history where work_item_id=$1 and event_type in ('JIRA_REOPENED','JIRA_NOT_REOPENED')),'-infinity'::timestamptz)
        limit 1`, [l.work_item_id, ['PENDING', 'IN_PROGRESS']])).rowCount;
      if (back && await reopen(conn, l, 'Task moved back to ' + (l.status === 'PENDING' ? 'Pending' : 'In progress') + ' in TestNexus')) {
        st = (await issue(conn, l.issue_key, 'status'))?.fields?.status; done = st?.statusCategory?.key === 'done';
      }
    }
    // Task set to In progress in TestNexus while the issue is still To Do in Jira: move it to In Progress (once per change).
    if (st?.statusCategory?.key === 'new' && l.status === 'IN_PROGRESS') {
      const fresh = (await db.query(`select 1 from work_item_history h where h.work_item_id=$1 and h.new_status='IN_PROGRESS' and h.event_type<>'JIRA_DONE'
          and h.created_at > coalesce((select max(created_at) from work_item_history where work_item_id=$1 and event_type in ('JIRA_MOVED','JIRA_NOT_MOVED','JIRA_REOPENED')),'-infinity'::timestamptz)
        limit 1`, [l.work_item_id])).rowCount;
      if (fresh) {
        const list = (await call(conn, 'GET', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions'))?.transitions || [];
        const to = list.find((t) => t?.to?.statusCategory?.key === 'indeterminate');
        if (to) {
          await call(conn, 'POST', '/rest/api/3/issue/' + encodeURIComponent(l.issue_key) + '/transitions', { transition: { id: to.id } });
          await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_MOVED',null,$2)", [l.work_item_id, 'Task In progress: Jira issue ' + l.issue_key + ' moved to ' + s(to.to?.name || to.name, 80) + '.']);
          st = (await issue(conn, l.issue_key, 'status'))?.fields?.status; done = st?.statusCategory?.key === 'done';
        } else {
          await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_NOT_MOVED',null,$2)", [l.work_item_id, 'Jira issue ' + l.issue_key + ' has no In Progress status to move to. It stays ' + s(st?.name, 80) + '.']);
        }
      }
    }
    // Ready for retest (developer says fixed) or Completed in TestNexus while the issue is open in Jira: move it to Done.
    // Not for Ready for retest that came from Jira itself (JIRA_DONE), so a person reopening it in Jira is not undone.
    if (!done && ['READY_FOR_RETEST', 'COMPLETED'].includes(l.status)) {
      const fresh = (await db.query(`select 1 from work_item_history h where h.work_item_id=$1 and h.new_status=$2 and h.event_type<>'JIRA_DONE'
          and h.created_at > coalesce((select max(created_at) from work_item_history where work_item_id=$1 and event_type in ('JIRA_CLOSED','JIRA_NOT_CLOSED')),'-infinity'::timestamptz)
        limit 1`, [l.work_item_id, l.status])).rowCount;
      if (fresh && await closeInJira(conn, l, l.status === 'READY_FOR_RETEST')) {
        st = (await issue(conn, l.issue_key, 'status'))?.fields?.status; done = st?.statusCategory?.key === 'done';
      }
    }
    if (done && !l.jira_done && OPEN_FOR_DONE.includes(l.status)) {
      await db.withTransaction(async (client) => {
        const r = await client.query("update work_items set status='READY_FOR_RETEST',updated_at=now() where id=$1 and status = any($2::text[]) returning id", [l.work_item_id, OPEN_FOR_DONE]);
        if (r.rowCount) {
          await client.query("insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,'JIRA_DONE',$2,'READY_FOR_RETEST',null,$3)",
            [l.work_item_id, l.status, 'Marked ' + (st?.name || 'Done') + ' in Jira (' + l.issue_key + '). Ready for retest.']);
          ready++;
        }
      });
    }
    await db.query('update jira_task_links set jira_status=$2,jira_done=$3,checked_at=now() where work_item_id=$1', [l.work_item_id, s(st?.name, 80) || null, done]);
  }
  return { checked: links.length, ready, commented, missing };
}

// Spaces with "Create a Jira Bug for each failed test" on: an open failed-test task of one of their imported stories
// gets a Jira Bug in the story's space, linked to the task (Done in Jira → Ready for retest, as for a hand link).
// Only tasks made after the switch was turned on. Returns { created, error } (error: the first Jira refusal, shown on the row).
async function createBugs(projectId, conn, keyLike = '%') {
  const on = Object.entries(conn.spaces || {}).filter(([k, v]) => v?.autoBug && keysOf(conn.projectKey).includes(k));
  if (!on.length) return { created: 0, error: null };
  const rows = (await db.query(`select w.id,w.task_number,w.title,w.description,w.created_at,l.issue_key story_key
      from work_items w join jira_story_links l on l.story_id=w.story_id
     where w.project_id=$1 and w.origin='FAILED_TEST' and w.deleted_at is null and w.status = any($2::text[]) and l.issue_key like $3
       and coalesce(w.metadata->>'setupNeeded','false')<>'true'
       and not exists (select 1 from jira_task_links t where t.work_item_id=w.id)
     order by w.created_at limit 50`, [projectId, OPEN_FOR_DONE, keyLike])).rows;
  let created = 0, error = null;
  const settings = Object.fromEntries(on);
  for (const t of rows) {
    const space = String(t.story_key).split('-')[0], sp = settings[space];
    if (!sp || (sp.autoBugSince && new Date(t.created_at) < new Date(sp.autoBugSince))) continue;
    const text = 'Failed test found by TestNexus: ' + taskNo(t.task_number) + ' · ' + s(t.title, 200)
      + '\nStory: ' + t.story_key + (t.description ? '\n\n' + s(t.description, 1500) : '')
      + '\n\nWhen this Bug is Done, TestNexus retests it and writes the result here.';
    let made;
    try {
      made = await call(conn, 'POST', '/rest/api/3/issue', { fields: { project: { key: space }, issuetype: { name: sp.bugType || 'Bug' }, summary: s('Failed test: ' + t.title, 250), description: adfDoc(text) } });
    } catch (e) { error = error || 'Could not create a Jira Bug in ' + space + ': ' + e.message; continue; }
    if (!made?.key) continue;
    // Another link may have been made meanwhile (a person linked the task by hand): keep that one.
    const r = await db.query(`insert into jira_task_links(work_item_id,project_id,issue_key,jira_status,jira_done,reported_history_at,linked_by,checked_at)
      values($1,$2,$3,null,false,now(),null,now()) on conflict(work_item_id) do nothing returning work_item_id`, [t.id, projectId, made.key]);
    if (r.rowCount) {
      await db.query("insert into work_item_history(work_item_id,event_type,performed_by,comment) values($1,'JIRA_BUG_CREATED',null,$2)", [t.id, 'Jira Bug ' + made.key + ' created and linked. When it is Done in Jira, this task becomes Ready for retest.']);
      created++;
    }
  }
  return { created, error };
}

// One Sync: tasks first (results to Jira, Done from Jira), then stories. Errors are saved for the screen.
const running = new Set();
// Right after a run made failed-test tasks: create their Jira Bugs now instead of at the next sync.
// Skipped while a sync of the project is running (that sync, or the next one, creates them).
async function createBugsNow(projectId) {
  if (running.has(projectId)) return { created: 0 };
  running.add(projectId);
  try {
    const conn = await connectionFor(projectId);
    const out = await createBugs(projectId, conn);
    if (out.error) await db.query('update jira_connections set last_sync_error=$2 where project_id=$1', [projectId, s(out.error, 300)]);
    return out;
  } finally { running.delete(projectId); }
}
// space: one connected space key (row Sync on the Jira tab); empty = every space (Sync of the whole project, automatic sync).
async function sync(projectId, userId = null, space = null) {
  if (running.has(projectId)) throw fail(409, 'A Jira sync is already running for this project.');
  running.add(projectId);
  const one = space ? s(space, 20).toUpperCase() : null;
  // Last sync of one space is kept in its settings; a full sync sets it for all spaces.
  const mark = (err) => one
    ? db.query("update jira_connections set space_settings=jsonb_set(space_settings,array[$2::text],coalesce(space_settings->$2,'{}'::jsonb)||jsonb_build_object('syncedAt',now(),'error',$3::text)) where project_id=$1", [projectId, one, err])
    : db.query("update jira_connections set last_sync_at=now(),last_sync_error=$2,space_settings=(select coalesce(jsonb_object_agg(k,coalesce(space_settings->k,'{}'::jsonb)||jsonb_build_object('syncedAt',now(),'error',$2::text)),'{}'::jsonb) from unnest(string_to_array(project_key,',')) k) where project_id=$1", [projectId, err]);
  try {
    const conn = await connectionFor(projectId);
    if (one && !keysOf(conn.projectKey).includes(one)) throw fail(400, 'Space ' + one + ' is not connected to this project.');
    for (const k of (one ? [one] : keysOf(conn.projectKey)).filter((k) => !conn.spaces?.[k]?.name)) {
      const pr = await call(conn, 'GET', '/rest/api/3/project/' + encodeURIComponent(k)).catch(() => null);
      if (pr?.name) await db.query("update jira_connections set space_settings=jsonb_set(space_settings,array[$2::text],coalesce(space_settings->$2,'{}'::jsonb)||jsonb_build_object('name',$3::text)) where project_id=$1", [projectId, k, s(pr.name, 200)]);
    }
    const like = one ? one + '-%' : '%';
    const bugs = await createBugs(projectId, conn, like);
    const tasks = await syncTasks(projectId, conn, like);
    const stories = await syncStories(projectId, conn, userId, like);
    await mark(bugs.error ? s(bugs.error, 300) : null);
    return { bugs: { created: bugs.created }, tasks, stories, space: one };
  } catch (e) {
    if (e.statusCode !== 400) await mark(s(e.message, 300)).catch(() => {});
    throw e;
  } finally { running.delete(projectId); }
}

// Row Edit on the Jira tab: the work types imported as stories from one space.
async function setSpace(projectId, userId, key, body) {
  const conn = await connectionFor(projectId);
  const k = s(key, 20).toUpperCase();
  if (!keysOf(conn.projectKey).includes(k)) throw fail(404, 'Space ' + k + ' is not connected to this project.');
  const types = typesOf(issueTypeOf(body?.issueType));
  conn.projectKey = k;
  conn.spaces = { ...conn.spaces, [k]: { ...(conn.spaces[k] || {}), types: types.join(',') } };
  const found = await check(conn);
  // "Create a Jira Bug for each failed test": the space must have a Bug work type. Kept as it was when not sent.
  const was = conn.spaces[k] || {};
  const autoBug = body?.autoBug === undefined ? !!was.autoBug : !!body.autoBug;
  let bugType = was.bugType || null;
  if (autoBug) {
    const pr = await call(conn, 'GET', '/rest/api/3/project/' + encodeURIComponent(k));
    bugType = (pr?.issueTypes || []).map((t) => t?.name).find((n) => String(n || '').toLowerCase() === 'bug') || null;
    if (!bugType) throw fail(400, 'Space ' + k + ' has no Bug work type in Jira. Add Bug to the space in Jira first, or leave this off.');
  }
  const bug = { autoBug, bugType, autoBugSince: autoBug ? (was.autoBug && was.autoBugSince ? was.autoBugSince : new Date().toISOString()) : null };
  await db.query("update jira_connections set space_settings=jsonb_set(space_settings,array[$2::text],coalesce(space_settings->$2,'{}'::jsonb)||jsonb_build_object('types',$3::text,'name',$5::text,'updatedAt',now(),'updatedByName',(select display_name from users where id=$4))||$6::jsonb),updated_by=$4,updated_at=now() where project_id=$1", [projectId, k, types.join(','), userId, found.spaceNames?.[k] || k, JSON.stringify(bug)]);
  await audit(projectId, userId, 'JIRA_SPACE_UPDATED', { space: k, types, autoBug });
  return { space: k, types, autoBug };
}

// Automatic Sync every JIRA_SYNC_MINUTES (default 10; 0 = only the Sync button).
let timer = null;
function start() {
  const minutes = Number(process.env.JIRA_SYNC_MINUTES ?? 10);
  if (timer || !(minutes > 0) || !db.isConfigured?.()) return;
  timer = setInterval(async () => {
    try {
      const rows = (await db.query('select project_id from jira_connections')).rows;
      for (const r of rows) await sync(r.project_id).catch(() => {});
    } catch { /* table not there yet (migration not run) */ }
  }, Math.max(1, minutes) * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { status, test, save, remove, spaces, setSpace, issues, importStories, suggestTypes, labelKind, linkTask, sync, createBugsNow, start, _: { http, adfText, splitDescription, storyFields, siteOf } };
