const { modelForProfile } = require('./aiModelProfiles');
const { inferTestCategory } = require('./testCategories');

const REQUEST_TIMEOUT_MS = Math.max(30000, Math.min(Number(process.env.QWEN_TIMEOUT_MS || 180000), 600000));
const MAX_CASES = Math.max(1, Math.min(Number(process.env.AI_REST_TEST_CASE_COUNT || 5), 12));

const PROMPT = `You are a senior REST API QA analyst operating under a strict evidence-grounding contract.
Generate executable REST API test cases from the BUSINESS REQUIREMENT and the supplied API OPERATIONS.

Hard rules:
- Test only selected API operations supplied in API OPERATIONS.
- Never invent an HTTP method, path, parameter, request field, response status, header, enum, validation rule or business rule not present in the requirement or operation evidence.
- A Swagger/OpenAPI operation is contract evidence; the BUSINESS REQUIREMENT determines which behavior is in scope.
- Manual operations may include requestTemplate values. Treat those as grounded baseline request values for headers, query, path parameters and body.
- You may vary a requestTemplate value only when the business requirement or supplied schema explicitly requires a positive, negative, boundary, or alternative-value scenario.
- Manual operations may have less schema evidence. When evidence is insufficient, generate only assertions supported by the requirement and manually supplied operation data.
- Never put passwords, bearer tokens, API keys or other secrets into generated test cases.
- Use relative operation paths exactly as provided.
- Path parameters must be represented in pathParams. Query parameters go in query. Request JSON goes in body. Ordinary non-secret headers go in headers.
- Prefer status assertions and explicit JSON assertions that can be proven from supplied evidence.
- Do not assume a 200 response when the contract declares another success status.
- Negative/boundary tests are allowed only when the business requirement or supplied schema explicitly supports that rule.
- Every test must have at least one deterministic assertion.
- Generate between 1 and requestedMaximumCases test cases. Do not create filler or duplicate tests merely to reach the maximum.

Saved secrets: values written like {{saved:password}} are real saved values that are hidden from you. When a test needs the real saved value (for example a valid login), copy the placeholder exactly. For negative tests use your own wrong values.

Allowed assertions. Each assertion is a JSON OBJECT (never a string), exactly in one of these forms:
{"operation":"STATUS_EQUALS","status":200}
{"operation":"HEADER_EXISTS","name":"content-type"}
{"operation":"HEADER_EQUALS","name":"content-type","value":"application/json"}
{"operation":"JSON_PATH_EXISTS","path":"data.id"}
{"operation":"JSON_PATH_EQUALS","path":"ok","value":true}
{"operation":"JSON_PATH_NOT_NULL","path":"data.id"}
{"operation":"BODY_CONTAINS","text":"Login successful."}
{"operation":"RESPONSE_TIME_AT_MOST","milliseconds":2000}

JSON paths use simple dot notation such as data.customer.id. Array indexes may use numeric segments such as data.items.0.id.

Return JSON only:
{
  "feature": string,
  "testCases": [
    {
      "id": "TC001",
      "title": string,
      "type": "positive"|"negative"|"boundary"|"functional",
      "priority": "low"|"medium"|"high",
      "preconditions": [string],
      "testData": object,
      "steps": [{"action": string,"target": string,"value": string|null}],
      "expectedResults": [string],
      "apiRequest": {
        "operationKey": string,
        "method": string,
        "path": string,
        "pathParams": object,
        "query": object,
        "headers": object,
        "body": any
      },
      "apiAssertions": [{"operation": string, ...the fields of that assertion}]
    }
  ]
}`;

function parseJson(raw) {
  const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch { throw new Error('AI provider returned invalid REST test JSON.'); }
}

async function callProvider(payload, modelTier) {
  if (!process.env.QWEN_API_KEY || !process.env.QWEN_BASE_URL) throw new Error('AI provider is not configured.');
  const { model } = modelForProfile(modelTier || 'strong');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${process.env.QWEN_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.QWEN_API_KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: JSON.stringify(payload) }],
        response_format: { type: 'json_object' },
        temperature: 0.05,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AI API error (${response.status}): ${(await response.text().catch(() => '')).slice(0, 300)}`);
    const data = await response.json();
    return parseJson(data.choices?.[0]?.message?.content);
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`AI REST test generation timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)} seconds.`);
    throw err;
  } finally { clearTimeout(timeout); }
}

function requestTemplate(op) {
  const template = { headers: {}, query: {}, pathParams: {}, body: op.request_example ?? op.requestExample ?? null };
  for (const parameter of op.parameters || []) {
    if (parameter?.example === undefined || parameter?.example === null || !parameter?.name) continue;
    const location = String(parameter.in || '').toLowerCase();
    if (location === 'header') template.headers[parameter.name] = parameter.example;
    else if (location === 'query') template.query[parameter.name] = parameter.example;
    else if (location === 'path') template.pathParams[parameter.name] = parameter.example;
  }
  return template;
}

function compactOperation(op) {
  return {
    id: op.id,
    operationKey: op.operation_key || op.operationKey,
    operationId: op.operation_id || op.operationId || null,
    method: op.method,
    path: op.path,
    summary: op.summary || '',
    description: op.description || '',
    parameters: op.parameters || [],
    requestSchema: op.request_schema || op.requestSchema || {},
    requestExample: op.request_example ?? op.requestExample ?? null,
    requestTemplate: requestTemplate(op),
    responses: op.responses || {},
    contentTypes: op.content_types || op.contentTypes || [],
  };
}

function objectOrEmpty(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }

function mergeGroundedRequest(tc, operation) {
  const defaults = operation.requestTemplate || { headers: {}, query: {}, pathParams: {}, body: null };
  const request = tc.apiRequest || {};
  request.pathParams = { ...objectOrEmpty(defaults.pathParams), ...objectOrEmpty(request.pathParams) };
  request.query = { ...objectOrEmpty(defaults.query), ...objectOrEmpty(request.query) };
  request.headers = { ...objectOrEmpty(defaults.headers), ...objectOrEmpty(request.headers) };
  if (!Object.prototype.hasOwnProperty.call(request, 'body') || request.body === undefined) request.body = defaults.body;
  return request;
}

// Some AI answers write an assertion as text ("STATUS_EQUALS 200", "JSON_PATH_EQUALS ok,true", "BODY_CONTAINS Login successful.").
// Turn that into the object form; the check stays exactly what the AI wrote. Anything that cannot be read is dropped.
function assertionObject(a) {
  if (a && typeof a === 'object') return a;
  const m = /^\s*([A-Z_]+)\s*(?:[:(]\s*)?([\s\S]*?)\s*\)?\s*$/.exec(String(a || ''));
  if (!m) return null;
  const op = m[1].toUpperCase(), rest = m[2].trim().replace(/^["']|["']$/g, '');
  const pair = () => { const i = rest.indexOf(','); return i < 0 ? [rest.trim(), undefined] : [rest.slice(0, i).trim(), rest.slice(i + 1).trim()]; };
  const literal = (v) => { if (v === undefined) return undefined; try { return JSON.parse(v); } catch { return v.replace(/^["']|["']$/g, ''); } };
  if (op === 'STATUS_EQUALS') return /^\d{3}$/.test(rest) ? { operation: op, status: Number(rest) } : null;
  if (op === 'RESPONSE_TIME_AT_MOST') return /^\d+/.test(rest) ? { operation: op, milliseconds: parseInt(rest, 10) } : null;
  if (op === 'BODY_CONTAINS') return rest ? { operation: op, text: rest } : null;
  if (op === 'HEADER_EXISTS') return rest ? { operation: op, name: rest } : null;
  if (op === 'JSON_PATH_EXISTS' || op === 'JSON_PATH_NOT_NULL') return rest ? { operation: op, path: rest } : null;
  if (op === 'HEADER_EQUALS') { const [name, value] = pair(); return name && value !== undefined ? { operation: op, name, value: String(literal(value)) } : null; }
  if (op === 'JSON_PATH_EQUALS') { const [path, value] = pair(); return path && value !== undefined ? { operation: op, path, value: literal(value) } : null; }
  return null;
}

function validate(result, operations) {
  if (!result || !Array.isArray(result.testCases) || !result.testCases.length) throw new Error('AI did not generate REST test cases.');
  if (result.testCases.length > MAX_CASES) throw new Error(`AI generated more than the allowed ${MAX_CASES} REST test cases.`);
  const allowed = new Map(operations.map((op) => [`${String(op.method).toUpperCase()} ${op.path}`, op]));
  const assertions = new Set(['STATUS_EQUALS','HEADER_EXISTS','HEADER_EQUALS','JSON_PATH_EXISTS','JSON_PATH_EQUALS','JSON_PATH_NOT_NULL','BODY_CONTAINS','RESPONSE_TIME_AT_MOST']);
  result.testCases.forEach((tc, index) => {
    tc.id = /^TC\d{3}$/i.test(String(tc.id || '')) ? String(tc.id).toUpperCase() : `TC${String(index + 1).padStart(3, '0')}`;
    if (!tc.title || !tc.apiRequest) throw new Error(`${tc.id} is missing title or apiRequest.`);
    tc.apiRequest.method = String(tc.apiRequest.method || '').toUpperCase();
    tc.apiRequest.path = String(tc.apiRequest.path || '');
    const key = `${tc.apiRequest.method} ${tc.apiRequest.path}`;
    const operation = allowed.get(key);
    if (!operation) throw new Error(`${tc.id} uses an operation that was not selected/discovered: ${key}.`);
    tc.apiRequest = mergeGroundedRequest(tc, operation);
    tc.apiRequest.operationKey = key;
    tc.apiAssertions = Array.isArray(tc.apiAssertions) ? tc.apiAssertions.map(assertionObject).filter((a) => assertions.has(String(a?.operation || '').toUpperCase())).map((a) => ({ ...a, operation: String(a.operation).toUpperCase() })) : [];
    if (!tc.apiAssertions.length) throw new Error(`${tc.id} has no supported deterministic REST assertion.`);
    tc.steps = Array.isArray(tc.steps) && tc.steps.length ? tc.steps : [{ action: `Send ${tc.apiRequest.method} request`, target: tc.apiRequest.path, value: null }];
    tc.expectedResults = Array.isArray(tc.expectedResults) ? tc.expectedResults : [];
    tc.preconditions = Array.isArray(tc.preconditions) ? tc.preconditions : [];
    tc.testData = tc.testData && typeof tc.testData === 'object' ? tc.testData : {};
    tc.type = ['positive','negative','boundary','functional'].includes(tc.type) ? tc.type : 'functional';
    tc.priority = ['low','medium','high'].includes(tc.priority) ? tc.priority : 'medium';
  });
  return result;
}

// Passwords, tokens, keys and similar saved values never go to the AI: they are replaced by {{saved:<name>}} on the way out
// and put back by the server when the tests come back, so the tests still use the real saved values.
const SECRET_KEY = /pass(word)?|pwd|secret|token|api[-_]?key|authori[sz]ation|credential|otp|pin$|cookie|session/i;
function maskSecrets(value, saved) {
  if (Array.isArray(value)) return value.map((v) => maskSecrets(v, saved));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY.test(k) && v !== null && v !== '' && (typeof v === 'string' || typeof v === 'number')) {
      const name = k.toLowerCase(); if (!(name in saved)) saved[name] = v; out[k] = '{{saved:' + name + '}}';
    } else out[k] = maskSecrets(v, saved);
  }
  return out;
}
function maskOperation(op, saved) {
  return { ...op,
    requestExample: maskSecrets(op.requestExample, saved),
    requestTemplate: maskSecrets(op.requestTemplate, saved),
    parameters: (op.parameters || []).map((p) => (p && SECRET_KEY.test(String(p.name || '')) && p.example != null ? { ...p, example: maskSecrets({ [p.name]: p.example }, saved)[p.name] } : p)) };
}
function restoreSecrets(value, saved) {
  if (typeof value === 'string') {
    const whole = /^\{\{saved:([^}]+)\}\}$/.exec(value);
    if (whole) return Object.prototype.hasOwnProperty.call(saved, whole[1].toLowerCase()) ? saved[whole[1].toLowerCase()] : value;
    return value.replace(/\{\{saved:([^}]+)\}\}/g, (m, n) => (Object.prototype.hasOwnProperty.call(saved, n.toLowerCase()) ? String(saved[n.toLowerCase()]) : m));
  }
  if (Array.isArray(value)) return value.map((v) => restoreSecrets(v, saved));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, restoreSecrets(v, saved)]));
  return value;
}

async function generateRestTestCases({ story, operations, modelTier = 'strong' }) {
  const compact = (operations || []).slice(0, 100).map(compactOperation);
  if (!compact.length) throw new Error('Select at least one REST operation before generating tests.');
  const saved = {};
  const result = await callProvider({ businessRequirement: story, apiOperations: compact.map((op) => maskOperation(op, saved)), requestedMaximumCases: MAX_CASES }, modelTier);
  const validated = validate(result, compact);
  // Only the request and its data get the real values back; texts keep the {{saved:…}} name so the password is not shown.
  for (const tc of validated.testCases) { tc.apiRequest = restoreSecrets(tc.apiRequest, saved); tc.testData = restoreSecrets(tc.testData, saved); }
  validated.testCases = validated.testCases.map((tc) => {
    const testCategory = inferTestCategory({ story, testCase: tc });
    return { ...tc, testCategory, testData: { ...(tc.testData || {}), __testCategory: testCategory } };
  });
  return validated;
}

module.exports = { generateRestTestCases, MAX_CASES };