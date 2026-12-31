// The server half of Shane's dashboard (/dashboard). Plain fetch, no packages.
//
// GET  /api/flava  -> { store, state, posts }   what has been decided, and what Postiz has for Flava
// POST /api/flava  { key, value }               saves one decision (value null removes it)
//
// Who gets in: only someone with the private link. The page proves it with a value made from the link's key,
// and only a fingerprint of that value is kept here, so nothing in this public repo opens the dashboard.
//
// Settings in Vercel (each works on its own):
//   KV_REST_API_URL + KV_REST_API_TOKEN   added by Vercel when an Upstash Redis store is connected. Saves decisions.
//   POSTIZ_API_KEY                        keeps the calendar live. Without it the page shows its last snapshot.
import { createHash, timingSafeEqual } from "node:crypto";

export const ACCESS_FINGERPRINT = "1a4f54aaa357ef77bd0db177edcfac97310ff0e5967e25176897f16afcfed209";
const FLAVA_CHANNEL = "cmvvkzyg20no0o91c8azs4nm7";
const HASH = "flava:dashboard";
const POSTS_MS = 5 * 60_000;
const KEY = /^(d|n|t|vo|rec|mv|add|rm):[A-Za-z0-9:_-]{1,60}$/;
const MAX_VALUE = 1200;
const MAX_ITEMS = 600;

const sha = (s) => createHash("sha256").update(String(s)).digest();
export function allowed(proof, fingerprint = ACCESS_FINGERPRINT) {
  if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof) || !/^[0-9a-f]{64}$/.test(fingerprint)) return false;
  return timingSafeEqual(sha(proof), Buffer.from(fingerprint, "hex"));
}

export function storeFrom(env, fetchImpl = fetch) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const run = async (...command) => {
    const r = await fetchImpl(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(command) });
    if (!r.ok) throw new Error(`store ${r.status}`);
    return (await r.json()).result;
  };
  return {
    async all() {
      const flat = (await run("HGETALL", HASH)) || [];
      const pairs = Array.isArray(flat) ? Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]) : Object.entries(flat);
      return Object.fromEntries(pairs.flatMap(([k, v]) => { try { return [[k, JSON.parse(v)]]; } catch { return []; } }));
    },
    count: () => run("HLEN", HASH),
    has: (k) => run("HEXISTS", HASH, k),
    set: (k, v) => run("HSET", HASH, k, v),
    remove: (k) => run("HDEL", HASH, k),
  };
}

const STATES = { QUEUE: "scheduled", PUBLISHED: "published", ERROR: "error", DRAFT: "draft" };
const ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#39;": "'", "&quot;": '"' };
const text = (html) => String(html || "").replace(/<\/p>\s*<p>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&(?:nbsp|amp|lt|gt|#39|quot);/g, (e) => ENTITIES[e]).trim();
const link = (s, host) => { try { const u = new URL(s); return u.protocol === "https:" && host.test(u.hostname) ? u.href : null; } catch { return null; } };
/** One Postiz post as the calendar draws it. Null when it belongs to another client. */
export function postOf(p) {
  if ((p.integration?.id || p.integrationId) !== FLAVA_CHANNEL || p.deletedAt || !STATES[p.state]) return null;
  const at = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(p.publishDate) ? p.publishDate : `${p.publishDate}Z`);
  if (Number.isNaN(at.getTime())) return null;
  const caption = text(p.content);
  const media = Array.isArray(p.image) ? p.image[0]?.path : null;
  return { id: String(p.id), at: at.toISOString(), state: STATES[p.state], title: caption.split("\n")[0].slice(0, 90) || "Post", caption: caption.slice(0, 2200), url: link(p.releaseURL, /(^|\.)instagram\.com$/), mp4: /\.mp4$/i.test(media || "") ? link(media, /^uploads\.postiz\.com$/) : null };
}

let kept = null;
/** Two months back to two months ahead. Null when Postiz isn't connected or doesn't answer and nothing is kept. */
export async function postsFrom(env, fetchImpl = fetch, now = Date.now()) {
  if (!env.POSTIZ_API_KEY) return null;
  if (kept && now - kept.at < POSTS_MS) return kept.posts;
  try {
    const iso = (d) => new Date(now + d * 86_400_000).toISOString().slice(0, 19);
    const r = await fetchImpl(`https://api.postiz.com/public/v1/posts?startDate=${iso(-62)}&endDate=${iso(62)}`, { headers: { Authorization: env.POSTIZ_API_KEY } });
    if (!r.ok) throw new Error(`postiz ${r.status}`);
    const data = await r.json();
    kept = { at: now, posts: (Array.isArray(data) ? data : data.posts || []).flatMap((p) => postOf(p) ?? []) };
  } catch (e) {
    console.error("[flava] posts", e.message);
  }
  return kept?.posts ?? null;
}

export async function handle({ method, proof, body }, env = process.env, deps = {}) {
  if (!allowed(proof, deps.fingerprint)) return [401, { error: "This needs the private link." }];
  const store = storeFrom(env, deps.fetch);
  if (method === "GET") {
    const [state, posts] = await Promise.all([store ? store.all() : {}, postsFrom(env, deps.fetch, deps.now)]);
    return [200, { store: !!store, state, posts }];
  }
  if (method !== "POST") return [405, { error: "Not something this can do." }];
  if (!store) return [503, { error: "Saving isn't connected yet." }];
  const { key, value } = body && typeof body === "object" ? body : {};
  if (typeof key !== "string" || !KEY.test(key)) return [400, { error: "That can't be saved here." }];
  if (value === null || value === undefined) { await store.remove(key); return [200, { ok: true }]; }
  const json = JSON.stringify(value);
  if (json.length > MAX_VALUE) return [400, { error: "That's too long. Keep it under 1,000 characters." }];
  if (!(await store.has(key)) && (await store.count()) >= MAX_ITEMS) return [409, { error: "The dashboard is full. Tell Archive." }];
  await store.set(key, json);
  return [200, { ok: true }];
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  try {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
    const [status, out] = await handle({ method: req.method, proof: req.headers["x-flava-proof"], body });
    res.status(status).json(out);
  } catch (e) {
    console.error("[flava]", e.message);
    res.status(502).json({ error: "That didn't save. Try again." });
  }
}
