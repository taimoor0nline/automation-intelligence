'use strict';
// smee.io relay for push webhooks while TestNexus runs on a local PC (GitHub cannot reach localhost).
// GitHub / GitLab send the push to the public smee.io channel (SMEE_URL); this server keeps one connection OUT to
// that channel (allowed by any router) and receives each message, then handles it like a direct webhook call.
// The webhook secret is still checked, so a message someone else posts to the channel cannot start a scan.
// Note: a smee channel is public; anyone who knows its address can read the push messages (no code, no secrets).
// SMEE_URL empty = relay off (e.g. a test server).
const pushWebhook = require('./pushWebhook');

const URL_OK = (u) => /^https:\/\/smee\.io\/[A-Za-z0-9_-]{6,64}$/.test(String(u || '').trim());
const state = { url: null, connected: false, lastMessageAt: null, lastError: null };
let stopped = true, controller = null;

async function deliver(data) {
  // smee sends the original headers (lower-case) and the parsed body; the body is turned back into JSON text
  // (GitHub signs compact JSON, which JSON.stringify gives back the same).
  const { body, query, timestamp, ...headers } = data || {};
  if (body === undefined) return;
  state.lastMessageAt = new Date();
  const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const r = await pushWebhook.handle({ headers, raw, scheduleId: null });
  if (r.status >= 400 && r.status !== 404) console.warn('[code-intelligence] push relay:', r.reply);
}

async function connect() {
  let wait = 5000;
  while (!stopped) {
    controller = new AbortController();
    try {
      const res = await fetch(state.url, { headers: { Accept: 'text/event-stream' }, signal: controller.signal });
      if (!res.ok || !res.body) throw new Error('smee.io answered ' + res.status);
      state.connected = true; state.lastError = null; wait = 5000;
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          let event = 'message'; const lines = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
          }
          if (event !== 'message' || !lines.length) continue; // "ready" / "ping" keep-alives
          let data; try { data = JSON.parse(lines.join('\n')); } catch { continue; }
          deliver(data).catch((e) => console.warn('[code-intelligence] push relay:', e.message));
        }
      }
      throw new Error('smee.io closed the connection');
    } catch (e) {
      state.connected = false;
      if (stopped) break;
      state.lastError = String(e.message || e).slice(0, 200);
      await new Promise((f) => { const t = setTimeout(f, wait); if (t.unref) t.unref(); });
      wait = Math.min(wait * 2, 60000);
    }
  }
}

function start() {
  const url = String(process.env.SMEE_URL || '').trim();
  if (!stopped || !url) return;
  if (!URL_OK(url)) { console.warn('[code-intelligence] SMEE_URL must look like https://smee.io/<channel>; push relay is off.'); return; }
  state.url = url; stopped = false;
  console.log('[code-intelligence] push relay: listening on ' + url);
  connect().catch(() => {});
}
function stop() { stopped = true; try { controller?.abort(); } catch {} }
const status = () => ({ on: !stopped, url: state.url, connected: state.connected, lastMessageAt: state.lastMessageAt, lastError: state.lastError });

module.exports = { start, stop, status, deliver };
