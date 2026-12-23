// API testing story → which endpoints of a project API it tests.
// 1) Endpoints written in the story ("POST /api/login" or "/api/login") are matched directly, no AI.
// 2) Otherwise the AI reads the story and the endpoint list (method, path, description only: no bodies,
//    headers, examples or secrets) and picks the endpoints. The person confirms the choice in the story form.
const { modelForProfile } = require('./aiModelProfiles');

const REQUEST_TIMEOUT_MS = 60000;
const MAX_OPERATIONS = 300;

const PROMPT = `You are a senior QA engineer. A business user story describes what an API must do.
From the list of API endpoints, choose the ones the story needs to test. Choose only endpoints from the list,
only the ones the story really needs (often 1 to 5), and none if nothing fits.
Return JSON only: {"operationKeys": ["METHOD /path", ...], "reason": "one short plain sentence"}`;

const norm = (p) => String(p || '').replace(/\/+$/, '').toLowerCase();

function endpointsInText(text) {
  const out = [];
  const re = /(?:\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+|(?<=^|[\s("'`]))(\/[A-Za-z0-9_\-{}.:]+(?:\/[A-Za-z0-9_\-{}.:]+)*)/g;
  let m;
  while ((m = re.exec(String(text || '')))) if (m[2].length > 2) out.push({ method: (m[1] || '').toUpperCase(), path: m[2].replace(/[.:]+$/, '').replace(/\/+$/, '') });
  return out;
}

function matchFromText(text, operations) {
  const want = endpointsInText(text);
  if (!want.length) return [];
  return operations.filter((o) => want.some((w) => norm(o.path) === norm(w.path) && (!w.method || String(o.method).toUpperCase() === w.method))).map((o) => o.operation_key);
}

async function askAi(story, operations) {
  if (!process.env.QWEN_API_KEY || !process.env.QWEN_BASE_URL) throw new Error('AI provider is not configured.');
  const { model } = modelForProfile('fast');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const list = operations.slice(0, MAX_OPERATIONS).map((o) => ({ key: o.operation_key, description: String(o.summary || o.description || '').slice(0, 200) }));
    const response = await fetch(`${process.env.QWEN_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.QWEN_API_KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: JSON.stringify({ story: String(story).slice(0, 12000), endpoints: list }) }],
        response_format: { type: 'json_object' },
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AI API error (${response.status}).`);
    const data = await response.json();
    const raw = String(data.choices?.[0]?.message?.content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw new Error('The AI answer could not be read.'); }
    const known = new Set(operations.map((o) => o.operation_key));
    const keys = [...new Set((Array.isArray(parsed.operationKeys) ? parsed.operationKeys : []).map((k) => String(k).trim()))].filter((k) => known.has(k));
    return { keys, reason: String(parsed.reason || '').slice(0, 300) };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The AI took too long to answer.');
    throw err;
  } finally { clearTimeout(timeout); }
}

async function suggestOperations({ story, operations }) {
  const ops = (operations || []).filter((o) => o && o.operation_key);
  if (!ops.length) return { operationKeys: [], source: 'NONE', reason: 'This API has no endpoints yet.' };
  const fromText = matchFromText(story, ops);
  if (fromText.length) return { operationKeys: fromText, source: 'STORY_TEXT', reason: 'These endpoints are written in the story.' };
  const ai = await askAi(story, ops);
  return { operationKeys: ai.keys, source: 'AI', reason: ai.reason };
}

module.exports = { suggestOperations, matchFromText };
