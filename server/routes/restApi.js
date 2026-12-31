const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../services/authService');
const { getSession } = require('../data/sessionStore');
const { discoverOpenApi, normalizeManualOperation, normalizeBaseUrl } = require('../services/restApiDiscoveryService');
const { generateRestTestCases } = require('../services/restTestCaseAiService');
const { suggestOperations } = require('../services/restEndpointSuggestService');
const { assessRestTestCases, generateRestAutomation, readinessSummary } = require('../services/restAutomationService');
const { executeSingleGeneratedSpec } = require('../services/singleSpecRunner');
const { buildAnalyticsReport } = require('../services/reportGenerator');
const { normalizeProfile } = require('../services/aiModelProfiles');
const persistence = require('../services/persistenceService');
const { listApiEnvironments, resolveApiAddress } = require('../services/restEnvironmentAddress');

const TEST_ID = /^TC(?:\d{3}|-H\d{3})$/;
const READY = 'READY';

function clean(value, max = 1000) { return String(value ?? '').trim().slice(0, max); }
function authType(value) {
  const type = String(value || 'NONE').toUpperCase();
  if (!['NONE','BASIC','BEARER','API_KEY_HEADER'].includes(type)) throw new Error('REST auth type must be NONE, BASIC, BEARER, or API_KEY_HEADER.');
  return type;
}
function safeAuthConfig(type, body = {}) {
  if (type === 'API_KEY_HEADER') {
    const headerName = clean(body.headerName, 100);
    if (!headerName) throw new Error('API key header name is required.');
    if (/^(authorization|proxy-authorization)$/i.test(headerName)) throw new Error('Use BEARER or BASIC for Authorization headers.');
    return { headerName };
  }
  return {};
}
function runtimeAuth(input, target, { requireSecret = true } = {}) {
  const type = authType(input?.type || target.auth_type || 'NONE');
  const runtime = { type, username: '', secret: '', headerName: '' };
  if (type === 'BASIC') { runtime.username = clean(input?.username, 300); runtime.secret = String(input?.secret || ''); }
  if (type === 'BEARER') runtime.secret = String(input?.secret || '');
  if (type === 'API_KEY_HEADER') { runtime.headerName = clean(input?.headerName || target.auth_config?.headerName, 100); runtime.secret = String(input?.secret || ''); }
  if (requireSecret && type !== 'NONE' && !runtime.secret) throw new Error('REST authentication secret is required for execution and is kept only in runtime memory.');
  if (requireSecret && type === 'BASIC' && !runtime.username) throw new Error('REST basic-auth username is required for execution.');
  if (type === 'API_KEY_HEADER' && !runtime.headerName) throw new Error('REST API-key header name is required.');
  return runtime;
}

// Same rule as the other project pages: an Admin sees every project; everyone else only the projects they are a member of.
// Adding, changing or deleting APIs and endpoints (and generating or running tests) needs the QA or project manager role
// in that project; any member can view them.
async function assertProjectAccess(req, projectId) {
  const role = String(req.user?.role || '').toUpperCase();
  if (role === 'ADMIN') return;
  const membership = await db.query('select project_role from project_members where project_id=$1 and user_id=$2', [projectId, req.user.sub]);
  if (!membership.rowCount) { const err = new Error('You do not have access to this project.'); err.statusCode = 403; throw err; }
  const projectRole = String(membership.rows[0].project_role || '').toUpperCase();
  if (req.method !== 'GET' && !['QA','PROJECT_MANAGER'].includes(projectRole)) { const err = new Error('Project QA or manager permission required.'); err.statusCode = 403; throw err; }
}

async function targetById(targetId) {
  const result = await db.query('select * from api_targets where id=$1', [targetId]);
  return result.rows[0] || null;
}

async function insertOperations(client, targetId, operations, replaceOpenApi = false) {
  if (replaceOpenApi) await client.query(`delete from api_operations where api_target_id=$1 and source='OPENAPI'`, [targetId]);
  for (const op of operations) {
    await client.query(
      `insert into api_operations(api_target_id,source,operation_key,operation_id,method,path,summary,description,parameters,request_schema,request_example,responses,content_types,summary_edited)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14)
       on conflict(api_target_id,operation_key) do update set source=excluded.source,operation_id=excluded.operation_id,method=excluded.method,path=excluded.path,summary=excluded.summary,description=excluded.description,parameters=excluded.parameters,request_schema=excluded.request_schema,request_example=excluded.request_example,responses=excluded.responses,content_types=excluded.content_types,summary_edited=excluded.summary_edited,enabled=true,updated_at=now()`,
      [targetId, op.source, op.operationKey, op.operationId, op.method, op.path, op.summary, op.description, JSON.stringify(op.parameters || []), JSON.stringify(op.requestSchema || {}), JSON.stringify(op.requestExample ?? null), JSON.stringify(op.responses || {}), JSON.stringify(op.contentTypes || []), op.summaryEdited === true]
    );
  }
}

router.get('/api/projects/:projectId/rest-targets', requireAuth, async (req, res) => {
  try {
    await assertProjectAccess(req, req.params.projectId, ['QA','MANAGER']);
    const result = await db.query(`select t.*, (select count(*)::int from api_operations o where o.api_target_id=t.id and o.enabled=true) as operation_count, (select count(*)::int from api_operations o where o.api_target_id=t.id and o.enabled=true and o.source='OPENAPI') as openapi_count, (select coalesce(u.display_name,u.email) from users u where u.id=t.created_by) as created_by_name from api_targets t where t.project_id=$1 order by t.created_at desc`, [req.params.projectId]);
    res.json({ ok: true, targets: result.rows });
  } catch (err) { res.status(err.statusCode || 500).json({ reply: err.message }); }
});

router.post('/api/projects/:projectId/rest-targets', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const project = await db.query('select id from projects where id=$1', [req.params.projectId]);
    if (!project.rowCount) return res.status(404).json({ reply: 'Project not found.' });
    const mode = String(req.body?.discoveryMode || req.body?.mode || 'MANUAL').toUpperCase();
    if (!['MANUAL','OPENAPI'].includes(mode)) return res.status(400).json({ reply: 'discoveryMode must be MANUAL or OPENAPI.' });
    const type = authType(req.body?.authType || 'NONE');
    const config = safeAuthConfig(type, req.body?.authConfig || {});
    let imported = null;
    let baseUrl = clean(req.body?.baseUrl, 2000);
    let name = clean(req.body?.name, 200) || 'REST API';
    let specificationUrl = null;
    let operations = [];
    if (mode === 'OPENAPI') {
      specificationUrl = clean(req.body?.specificationUrl || req.body?.swaggerUrl, 3000);
      if (!specificationUrl) return res.status(400).json({ reply: 'Swagger/OpenAPI URL is required.' });
      imported = await discoverOpenApi(specificationUrl);
      baseUrl = clean(req.body?.baseUrl, 2000) || imported.baseUrl;
      name = clean(req.body?.name, 200) || imported.title;
      specificationUrl = imported.specificationUrl;
      operations = imported.operations;
    } else {
      if (!baseUrl) return res.status(400).json({ reply: 'Base URL is required for a manual REST target.' });
      if (req.body?.operation) operations = [normalizeManualOperation(req.body.operation)];
    }
    baseUrl = normalizeBaseUrl(baseUrl);
    const target = await db.withTransaction(async (client) => {
      const inserted = await client.query(
        `insert into api_targets(project_id,name,discovery_mode,base_url,specification_url,auth_type,auth_config,created_by) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8) returning *`,
        [req.params.projectId, name, mode, baseUrl, specificationUrl, type, JSON.stringify(config), req.user.sub]
      );
      if (operations.length) await insertOperations(client, inserted.rows[0].id, operations);
      return inserted.rows[0];
    });
    res.status(201).json({ ok: true, target, imported: imported ? { format: imported.format, version: imported.version, operationCount: operations.length } : null });
  } catch (err) { res.status(400).json({ reply: err.message }); }
});

router.post('/api/rest-targets/:targetId/refresh', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    if (target.discovery_mode !== 'OPENAPI' || !target.specification_url) return res.status(409).json({ reply: 'Only OpenAPI/Swagger targets can be refreshed.' });
    const imported = await discoverOpenApi(target.specification_url);
    await db.withTransaction(async (client) => {
      await client.query('update api_targets set base_url=$1,specification_url=$2,updated_at=now() where id=$3', [imported.baseUrl, imported.specificationUrl, target.id]);
      await insertOperations(client, target.id, imported.operations, true);
    });
    res.json({ ok: true, format: imported.format, operationCount: imported.operations.length, baseUrl: imported.baseUrl });
  } catch (err) { res.status(400).json({ reply: err.message }); }
});

router.get('/api/rest-targets/:targetId/operations', requireAuth, async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const result = await db.query(`select * from api_operations where api_target_id=$1 and enabled=true order by path,method`, [req.params.targetId]);
    res.json({ ok: true, operations: result.rows });
  } catch (err) { res.status(err.statusCode || 500).json({ reply: err.message }); }
});

// Project → APIs: import (or import again) the endpoints of any API from a Swagger / OpenAPI link, Manual APIs too.
// Swagger endpoints are added or updated; endpoints added by hand stay. The API's base URL is kept (set only when empty).
// A description or request example typed by hand is kept when the Swagger file has none for that endpoint.
router.post('/api/rest-targets/:targetId/import-openapi', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const url = clean(req.body?.specificationUrl || target.specification_url, 2000);
    if (!url) return res.status(400).json({ reply: 'Enter the Swagger / OpenAPI link, e.g. https://api.example.com/swagger/v1/swagger.json' });
    const imported = await discoverOpenApi(url);
    if (!imported.operations.length) return res.status(400).json({ reply: 'The Swagger file has no endpoints.' });
    const before = new Map((await db.query('select operation_key,summary,summary_edited,request_example,enabled from api_operations where api_target_id=$1', [target.id])).rows.map((r) => [r.operation_key, r]));
    for (const op of imported.operations) {
      const old = before.get(op.operationKey); if (!old) continue;
      // A description typed by hand (Edit endpoint) stays; the Swagger text does not replace it.
      if (old.summary_edited && old.summary) { op.summary = old.summary; op.summaryEdited = true; }
      else if (old.summary && (!op.summary || op.summary === op.operationKey || op.summary === op.operationId)) op.summary = old.summary;
      if ((op.requestExample === null || op.requestExample === undefined) && old.request_example !== null) op.requestExample = old.request_example;
    }
    await db.withTransaction(async (client) => {
      await client.query("update api_targets set specification_url=$1, base_url=coalesce(nullif(base_url,''),$2), updated_at=now() where id=$3", [imported.specificationUrl || url, imported.baseUrl, target.id]);
      await insertOperations(client, target.id, imported.operations, true);
    });
    // A removed endpoint that Swagger brings back counts as new.
    const added = imported.operations.filter((op) => !before.has(op.operationKey) || before.get(op.operationKey).enabled === false).length;
    res.json({ ok: true, operationCount: imported.operations.length, added, updated: imported.operations.length - added });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: 'Could not import from Swagger: ' + err.message }); }
});
// Story form (API testing story): suggest the endpoints of this API that the story tests.
// Endpoints written in the story are matched first; otherwise the AI picks from method, path and description only.
router.post('/api/rest-targets/:targetId/suggest-operations', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const story = clean(req.body?.story, 12000);
    if (!story) return res.status(400).json({ reply: 'Write the story first, then ask for endpoint suggestions.' });
    const ops = await db.query('select operation_key,method,path,summary,description from api_operations where api_target_id=$1 and enabled=true order by path,method', [target.id]);
    res.json({ ok: true, ...(await suggestOperations({ story, operations: ops.rows })) });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: 'Could not suggest endpoints: ' + err.message }); }
});
router.post('/api/rest-targets/:targetId/operations', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const operation = normalizeManualOperation(req.body || {});
    await db.withTransaction(async (client) => insertOperations(client, req.params.targetId, [operation]));
    const saved = await db.query('select * from api_operations where api_target_id=$1 and operation_key=$2', [req.params.targetId, operation.operationKey]);
    res.status(201).json({ ok: true, operation: saved.rows[0] });
  } catch (err) { res.status(400).json({ reply: err.message }); }
});

// Project → APIs: change an API's name, base URL or login type (passwords and tokens are never saved; they are typed when running).
router.patch('/api/rest-targets/:targetId', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'API not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const name = clean(req.body?.name, 200);
    if (!name) return res.status(400).json({ reply: 'API name is required.' });
    const baseUrl = normalizeBaseUrl(clean(req.body?.baseUrl, 2000) || target.base_url);
    const type = authType(req.body?.authType || target.auth_type || 'NONE');
    const config = safeAuthConfig(type, req.body?.authConfig || {});
    const saved = await db.query('update api_targets set name=$1, base_url=$2, auth_type=$3, auth_config=$4::jsonb, updated_at=now() where id=$5 returning *', [name, baseUrl, type, JSON.stringify(config), target.id]);
    res.json({ ok: true, target: saved.rows[0] });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// API page → "Address per environment": the address this API has in each project environment (QA, Staging, Live).
router.get('/api/rest-targets/:targetId/environments', requireAuth, async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'API not found.' });
    await assertProjectAccess(req, target.project_id);
    res.json({ ok: true, baseUrl: target.base_url, environments: await listApiEnvironments(target) });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// Environments tab → environment popup → "API addresses": every API of the project with its address in this environment.
router.get('/api/projects/:projectId/api-addresses', requireAuth, async (req, res) => {
  try {
    await assertProjectAccess(req, req.params.projectId);
    const envId = /^[0-9a-f-]{36}$/i.test(String(req.query.environmentId || '')) ? String(req.query.environmentId) : null;
    if (envId) {
      const env = await db.query('select 1 from project_environments where id=$1 and project_id=$2', [envId, req.params.projectId]);
      if (!env.rowCount) return res.status(404).json({ reply: 'Environment not found.' });
    }
    const r = await db.query(`select t.id, t.name, t.base_url, a.base_url api_url from api_targets t
      left join api_target_environments a on a.api_target_id = t.id and a.environment_id = $2
      where t.project_id = $1 order by lower(t.name)`, [req.params.projectId, envId]);
    res.json({ ok: true, apis: r.rows.map((x) => ({ id: x.id, name: x.name, baseUrl: x.base_url, apiUrl: x.api_url || null })) });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// Save one environment's address for this API. Empty = the environment uses the API's own base URL.
router.put('/api/rest-targets/:targetId/environments/:environmentId', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'API not found.' });
    await assertProjectAccess(req, target.project_id);
    const env = await resolveApiAddress(target, req.params.environmentId);
    const raw = clean(req.body?.baseUrl, 2000);
    if (!raw) await db.query('delete from api_target_environments where api_target_id=$1 and environment_id=$2', [target.id, env.environmentId]);
    else {
      const baseUrl = normalizeBaseUrl(raw);
      await db.query(`insert into api_target_environments(api_target_id,environment_id,base_url,updated_by) values($1,$2,$3,$4)
        on conflict (api_target_id,environment_id) do update set base_url=excluded.base_url, updated_by=excluded.updated_by, updated_at=now()`,
        [target.id, env.environmentId, baseUrl, req.user?.sub || null]);
    }
    res.json({ ok: true, environments: await listApiEnvironments(target) });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// Project → APIs: delete an API and its endpoints. Past runs and their results stay (they only lose the link to this API).
router.delete('/api/rest-targets/:targetId', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'API not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    await db.query('delete from api_targets where id=$1', [target.id]);
    res.json({ ok: true });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// Project → APIs: remove one endpoint. It is only hidden (enabled=false), so past tests and results keep their data; adding it again brings it back.
router.delete('/api/rest-targets/:targetId/operations/:operationId', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'API not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const saved = await db.query('update api_operations set enabled=false, updated_at=now() where id=$1 and api_target_id=$2 and enabled=true returning id', [req.params.operationId, target.id]);
    if (!saved.rowCount) return res.status(404).json({ reply: 'Endpoint not found.' });
    await db.query('update api_targets set updated_at=now() where id=$1', [target.id]);
    res.json({ ok: true });
  } catch (err) { res.status(err.statusCode || 400).json({ reply: err.message }); }
});

// Edit the description of one endpoint only: method, path, request body, parameters and tests stay as they are.
router.patch('/api/rest-targets/:targetId/operations/:operationId', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const target = await targetById(req.params.targetId);
    if (!target) return res.status(404).json({ reply: 'REST target not found.' });
    await assertProjectAccess(req, target.project_id, ['QA','MANAGER']);
    const summary = clean(req.body?.summary, 300);
    const saved = await db.query('update api_operations set summary=$1, summary_edited=true, updated_at=now() where id=$2 and api_target_id=$3 returning *', [summary || null, req.params.operationId, req.params.targetId]);
    if (!saved.rowCount) return res.status(404).json({ reply: 'Endpoint not found.' });
    res.json({ ok: true, operation: saved.rows[0] });
  } catch (err) { res.status(err.status || err.statusCode || 400).json({ reply: err.message }); }
});

function normalizeReviewedRestCases(input, fallback) {
  if (!Array.isArray(input)) return fallback;
  const seen = new Set();
  return input.slice(0, 50).map((raw, index) => {
    let id = clean(raw?.id, 20).toUpperCase();
    if (!TEST_ID.test(id) || seen.has(id)) id = `TC-H${String(index + 1).padStart(3, '0')}`;
    seen.add(id);
    return {
      id,
      title: clean(raw?.title, 300),
      type: ['positive','negative','boundary','functional','custom'].includes(String(raw?.type || '').toLowerCase()) ? String(raw.type).toLowerCase() : 'functional',
      priority: ['low','medium','high'].includes(String(raw?.priority || '').toLowerCase()) ? String(raw.priority).toLowerCase() : 'medium',
      preconditions: Array.isArray(raw?.preconditions) ? raw.preconditions.slice(0, 20).map((x) => clean(x, 500)) : [],
      testData: raw?.testData && typeof raw.testData === 'object' ? raw.testData : {},
      steps: Array.isArray(raw?.steps) ? raw.steps.slice(0, 30).map((step) => ({ action: clean(step?.action ?? step, 500), target: clean(step?.target, 500), value: step?.value ?? null })) : [],
      expectedResults: Array.isArray(raw?.expectedResults) ? raw.expectedResults.slice(0, 20).map((x) => clean(x, 700)) : [],
      apiRequest: raw?.apiRequest && typeof raw.apiRequest === 'object' ? raw.apiRequest : null,
      apiAssertions: Array.isArray(raw?.apiAssertions) ? raw.apiAssertions.slice(0, 30) : [],
      source: raw?.source || 'ai-reviewed',
    };
  }).filter((tc) => tc.title && tc.apiRequest);
}

async function loadRestTarget(targetId, operationIds) {
  const target = await targetById(targetId);
  if (!target) throw new Error('REST target not found.');
  const ids = Array.isArray(operationIds) ? operationIds.filter(Boolean).slice(0, 100) : [];
  const operationsResult = ids.length
    ? await db.query('select * from api_operations where api_target_id=$1 and enabled=true and id=any($2::uuid[]) order by path,method', [targetId, ids])
    : await db.query('select * from api_operations where api_target_id=$1 and enabled=true order by path,method', [targetId]);
  if (!operationsResult.rows.length) throw new Error('Select at least one REST operation.');
  return { target, operations: operationsResult.rows };
}

router.post('/api/rest/sessions/:sessionId/generate', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  try {
    const story = clean(req.body?.story, 12000);
    if (!story) return res.status(400).json({ reply: 'Business/API requirement is required.' });
    const { target, operations } = await loadRestTarget(req.body?.apiTargetId, req.body?.operationIds);
    await assertProjectAccess(req, target.project_id);
    const repositoryId = clean(req.body?.repositoryId, 100) || null;
    if (repositoryId) {
      const repo = await db.query('select id from source_repositories where id=$1 and project_id=$2 and source_enabled=true', [repositoryId, target.project_id]);
      if (!repo.rowCount) return res.status(400).json({ reply: 'Source repository does not belong to the REST target project.' });
    }
    // Started from an API testing story: the story must belong to the same project as the API.
    const storyId = /^[0-9a-f-]{36}$/i.test(clean(req.body?.storyId, 40)) ? clean(req.body.storyId, 40) : null;
    if (storyId && db.isConfigured()) {
      const st = await db.query('select id from project_stories where id=$1 and project_id=$2', [storyId, target.project_id]);
      if (!st.rowCount) return res.status(400).json({ reply: 'The story does not belong to the project of this API.' });
    }
    // The chosen environment's address for this API (API testing page → Environment); none chosen = the API's base URL.
    const address = await resolveApiAddress(target, req.body?.environmentId || null);
    const modelTier = normalizeProfile(req.body?.aiModelTier || process.env.AI_MODEL_DEFAULT || 'strong');
    const generated = await generateRestTestCases({ story, operations, modelTier });
    const session = getSession(req.params.sessionId);
    session.state = 'AWAITING_APPROVAL';
    session.targetType = 'REST';
    session.story = story;
    session.targetUrl = address.baseUrl;
    session.environment = address.environment || clean(req.body?.environment, 100) || 'Test';
    session.projectId = target.project_id;
    session.repositoryId = repositoryId;
    session.apiTargetId = target.id;
    session.apiOperationIds = operations.map((op) => op.id);
    session.apiOperations = operations;
    session.apiAuth = runtimeAuth(req.body?.apiAuth || { type: target.auth_type }, target, { requireSecret: false });
    session.aiModelTier = modelTier;
    session.pageDiscoveries = [];
    session.testCases = assessRestTestCases(generated.testCases.map((tc) => ({ ...tc, source: 'ai' })), operations);
    session.automationReadiness = readinessSummary(session.testCases);
    session.readinessValidated = true;
    session.failureAnalyses = [];
    // Link the generated API tests to their story, so they appear under the story like its website tests.
    if (storyId) {
      session.projectStoryId = storyId;
      session.contextSource = { type: 'STORY', storyId, taskId: null };
      if (persistence.enabled()) {
        await persistence.persistSession(req.params.sessionId, session, { projectId: target.project_id, repositoryId, userId: req.user?.sub || null });
        await db.query('update test_sessions set project_story_id=$1 where id=$2', [storyId, req.params.sessionId]);
        await db.query('insert into story_test_sessions(story_id,session_id) values($1,$2) on conflict do nothing', [storyId, req.params.sessionId]);
      }
    }
    res.json({ ok: true, feature: generated.feature || target.name, targetType: 'REST', target: { id: target.id, name: target.name, baseUrl: session.targetUrl, environment: session.environment, discoveryMode: target.discovery_mode, authType: target.auth_type }, operationCount: operations.length, testCases: session.testCases, automationReadiness: session.automationReadiness, readinessPending: false });
  } catch (err) { res.status(400).json({ reply: err.message }); }
});

router.post('/api/rest/sessions/:sessionId/run', requireAuth, requireRole('QA','MANAGER'), async (req, res) => {
  const session = getSession(req.params.sessionId);
  try {
    if (session.targetType !== 'REST') return res.status(409).json({ reply: 'This session is not a REST API test session.' });
    const loaded = await loadRestTarget(session.apiTargetId, session.apiOperationIds);
    await assertProjectAccess(req, loaded.target.project_id);
    const operations = Array.isArray(session.apiOperations) && session.apiOperations.length ? session.apiOperations : loaded.operations;
    session.apiAuth = runtimeAuth(req.body?.apiAuth || session.apiAuth || { type: loaded.target.auth_type }, loaded.target, { requireSecret: true });
    session.testCases = assessRestTestCases(normalizeReviewedRestCases(req.body?.reviewedTestCases, session.testCases), operations);
    session.automationReadiness = readinessSummary(session.testCases);
    session.readinessValidated = true;
    const allIds = session.testCases.map((tc) => tc.id);
    const approved = (Array.isArray(req.body?.approvedIds) ? req.body.approvedIds : []).map((x) => String(x).toUpperCase()).filter((id) => allIds.includes(id));
    if (!approved.length) return res.status(400).json({ reply: 'Select at least one reviewed REST test case.' });
    const selected = session.testCases.filter((tc) => approved.includes(tc.id));
    const blocked = selected.filter((tc) => tc.automationReadiness?.status !== READY);
    if (blocked.length) return res.status(422).json({ reply: 'One or more selected REST tests are not Automation Ready.', unsupportedTestCases: blocked, automationReadiness: session.automationReadiness });
    // The API's address must answer first: otherwise a plain message and no run.
    await require('../services/restEnvironmentAddress').assertApiReachable(session.targetUrl);
    const generated = generateRestAutomation(selected);
    session.generatedScript = [{ ...generated, testCaseIds: approved }];
    session.approvedIds = approved;
    session.failureAnalyses = [];
    session.state = 'RUNNING';
    const execResult = await executeSingleGeneratedSpec(generated, { targetType: 'REST', baseUrl: session.targetUrl, apiAuth: session.apiAuth });
    if (!execResult.ok || !execResult.summary) { session.state = 'AWAITING_APPROVAL'; return res.status(500).json({ reply: `REST automation execution could not complete: ${execResult.error || 'unknown error'}` }); }
    const summary = execResult.summary;
    const runNumber = (session.runHistory?.length || 0) + 1;
    const completedAt = new Date().toISOString();
    const deterministicFindings = (summary.tests || []).filter((test) => test.fail).map((test) => ({ testCase: test.testCaseId, category: 'API_RESPONSE_MISMATCH', expected: (session.testCases.find((tc) => tc.id === test.testCaseId)?.expectedResults || []).join('; '), observed: test.err?.message || 'REST assertion failed.', aiRecommended: true }));
    const historyEntry = { runNumber, completedAt, approvedIds: [...approved], summary, deterministicFindings, analysisStatus: summary.failed > 0 ? 'PENDING' : 'NOT_REQUIRED', failureAnalyses: [] };
    session.runHistory = [...(session.runHistory || []), historyEntry].slice(-20);
    session.lastResults = { execResult, summary, runNumber, deterministicFindings };
    session.artifacts = null;
    session.reportHtml = buildAnalyticsReport({ sessionId: req.params.sessionId, story: session.story, targetUrl: session.targetUrl, environment: session.environment, summary, analyses: [], model: session.aiModelTier || 'strong' });
    session.state = 'DONE';
    res.json({ ok: true, reply: `REST run #${runNumber} complete: ${summary.total} tests, ${summary.passed} passed, ${summary.failed} failed.`, targetType: 'REST', runNumber, canRunAgain: true, summary, deterministicFindings, failureAnalyses: [], analysisPending: summary.failed > 0, analysisUrl: summary.failed > 0 ? '/api/test-results/analyze' : null, automationReadiness: session.automationReadiness, runtimePreflight: { status: 'PASSED', generationMode: generated.generationMode }, reportUrl: `/api/reports/${encodeURIComponent(req.params.sessionId)}`, generatedFile: generated.fileName });
  } catch (err) {
    session.state = session.state === 'RUNNING' ? 'AWAITING_APPROVAL' : session.state;
    res.status(500).json({ reply: err.message });
  }
});

module.exports = router;
