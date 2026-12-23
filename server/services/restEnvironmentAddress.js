// API address per environment (Project → APIs → API page → "Address per environment").
// The same API runs on QA, Staging or Live: each environment can have its own address for the API.
// An environment without an address uses the API's own base URL.
const db = require('../db');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, message) { const e = new Error(message); e.statusCode = status; return e; }

// Environments of the API's project with the address the API uses in each.
async function listApiEnvironments(target) {
  const r = await db.query(
    `select e.id, e.name, e.stage_type, e.is_default, e.base_url website_url, a.base_url api_url
       from project_environments e
       left join api_target_environments a on a.environment_id = e.id and a.api_target_id = $2
      where e.project_id = $1 and e.is_active = true
      order by e.is_default desc, e.name`,
    [target.project_id, target.id]);
  return r.rows.map((x) => ({ id: x.id, name: x.name, stageType: x.stage_type, isDefault: x.is_default, websiteUrl: x.website_url,
    apiUrl: x.api_url || null, address: x.api_url || target.base_url }));
}

// The address and environment name a run uses. No environment chosen → the API's own base URL.
async function resolveApiAddress(target, environmentId) {
  if (!environmentId) return { environmentId: null, environment: null, baseUrl: target.base_url };
  if (!UUID_RE.test(String(environmentId))) throw fail(400, 'Choose a valid environment.');
  const r = await db.query(
    `select e.id, e.name, a.base_url api_url
       from project_environments e
       left join api_target_environments a on a.environment_id = e.id and a.api_target_id = $3
      where e.project_id = $1 and e.id = $2 and e.is_active = true`,
    [target.project_id, environmentId, target.id]);
  if (!r.rowCount) throw fail(404, 'Environment not found or disabled.');
  return { environmentId: r.rows[0].id, environment: r.rows[0].name, baseUrl: r.rows[0].api_url || target.base_url };
}

module.exports = { listApiEnvironments, resolveApiAddress };
