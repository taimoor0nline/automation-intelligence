// Import from Jira → "Test as": for stories without a label, the AI reads the story text (title, story, acceptance
// criteria only: no passwords, tokens or other secrets) and picks how TestNexus tests it: Website, API or Security.
// The person sees the choice in the import popup and can change it before importing.
const { modelForProfile } = require('./aiModelProfiles');

const REQUEST_TIMEOUT_MS = 60000;
const KINDS = ['FUNCTIONAL', 'API', 'SECURITY'];

const PROMPT = `You are a senior QA engineer. For each user story, decide how it is tested:
- "FUNCTIONAL": a person uses the website (pages, screens, forms, buttons, what the user sees).
- "API": the story is about calling an API or backend service directly (endpoints, requests, JSON answers, status codes, "through the API").
- "SECURITY": the story's main goal is protection (refusing fake or missing logins or tokens, access to other users' data, sessions, old API versions, injection, rate limits).
Pick exactly one type per story. When unsure, pick "FUNCTIONAL".
Return JSON only: {"stories": [{"key": "ABC-1", "type": "FUNCTIONAL|API|SECURITY", "reason": "one short plain sentence"}]}`;

async function suggestStoryTypes(stories) {
  if (!process.env.QWEN_API_KEY || !process.env.QWEN_BASE_URL) throw new Error('AI provider is not configured');
  const { model } = modelForProfile('fast');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const list = stories.slice(0, 50).map((x) => ({ key: x.key, title: String(x.title || '').slice(0, 250), story: String(x.story || '').slice(0, 2000), acceptanceCriteria: String(x.criteria || '').slice(0, 2000) }));
    const response = await fetch(`${process.env.QWEN_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.QWEN_API_KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: JSON.stringify({ stories: list }) }],
        response_format: { type: 'json_object' },
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AI API error ${response.status}`);
    const data = await response.json();
    const raw = String(data.choices?.[0]?.message?.content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw new Error('the AI answer could not be read'); }
    const asked = new Set(list.map((x) => x.key));
    const out = {};
    for (const x of Array.isArray(parsed.stories) ? parsed.stories : []) {
      const key = String(x?.key || '').toUpperCase(), type = String(x?.type || '').toUpperCase();
      if (asked.has(key) && KINDS.includes(type)) out[key] = { type, reason: String(x.reason || '').slice(0, 200) };
    }
    return out;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('the AI took too long to answer');
    throw err;
  } finally { clearTimeout(timeout); }
}

module.exports = { suggestStoryTypes };
