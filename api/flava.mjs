// The server half of Shane's dashboard (/dashboard).
//
// GET  /api/flava  -> { store, state, posts, videos }   what has been decided, what Postiz has for Flava, and links to the review videos
// PUT  /api/flava  { video } -> { url }                 a one-hour link Archive uploads a review video to (tools/dashboard-video.mjs)
// POST /api/flava  { key, value } -> { state }          saves one decision (value null removes it) and answers with everything saved
//
// Who gets in: only someone with the private link. The page proves it with a value made from the link's key,
// and only a fingerprint of that value is kept here, so nothing in this public repo opens the dashboard.
//
// Settings in Vercel (each works on its own):
//   BLOB_STORE_ID     added by Vercel when the project's private Blob store is connected. Saves decisions and holds the review videos.
//   POSTIZ_API_KEY    keeps the calendar live, and puts a finished reel in the queue when Shane approves it.
//
// Approving a finished reel queues it for its day in the sealed plan, or the next open posting time if that has passed.
// Taking the approval back takes it out of the queue. Only what Archive sealed can be queued: the page sends an id, never a caption.
import * as blob from "@vercel/blob";
import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

export const ACCESS_FINGERPRINT = "1a4f54aaa357ef77bd0db177edcfac97310ff0e5967e25176897f16afcfed209";
// Archive's own key for adding review videos. tools/dashboard-video.mjs makes a new one.
export const UPLOAD_FINGERPRINT = "20a6e58d4d492280dd92cea6f0656a18d96eab8b91be1033c8b5fbd0eeadbfbf";
const FLAVA_CHANNEL = "cmvvkzyg20no0o91c8azs4nm7";
const POSTIZ = "https://api.postiz.com/public/v1";
const STATE = "dashboard/state.json";
const VIDEOS = "cuts/";
const NY = "America/New_York";
const HOUR = 3_600_000;
const POSTS_MS = 5 * 60_000;
const KEY = /^(d|n|t|vo|rec|mv|add|rm):[A-Za-z0-9:_-]{1,60}$/; // "p:" (what was queued) is only ever written here
const MAX_VALUE = 1200;
const MAX_ITEMS = 600;

const sha = (s) => createHash("sha256").update(String(s)).digest();
export function allowed(proof, fingerprint = ACCESS_FINGERPRINT) {
  if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof) || !/^[0-9a-f]{64}$/.test(fingerprint)) return false;
  return timingSafeEqual(sha(proof), Buffer.from(fingerprint, "hex"));
}

// ---------------------------------------------------------------- saving

class Problem extends Error { constructor(status, message) { super(message); this.status = status; } }

/** All decisions live in one private file. Each change is written only if nobody else changed it meanwhile, and tried again if they did. */
export function storeFrom(env, sdk = blob) {
  if (!env.BLOB_STORE_ID && !env.BLOB_READ_WRITE_TOKEN) return null;
  const read = async () => {
    const r = await sdk.get(STATE, { access: "private", useCache: false });
    return r?.stream ? { state: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag } : { state: {}, etag: null };
  };
  return {
    all: async () => (await read()).state,
    /** `change` edits the state it is given, and returns false when there is nothing to save. */
    async update(change) {
      for (let i = 0; i < 8; i++) {
        const { state, etag } = await read();
        if (change(state) === false) return state;
        try {
          await sdk.put(STATE, JSON.stringify(state), { access: "private", contentType: "application/json", ...(etag ? { ifMatch: etag, allowOverwrite: true } : { allowOverwrite: false }) });
          return state;
        } catch (e) {
          // Without an etag the file was new to us, so "it already exists" also means someone else was first.
          if (!(e instanceof sdk.BlobPreconditionFailedError) && etag) throw e;
          if (!etag && i > 2) throw e;
          await new Promise((done) => setTimeout(done, 40 + Math.random() * 120 * (i + 1)));
        }
      }
      throw new Error("too many people saving at once");
    },
  };
}

let links = null;
/** Six-hour links to the review videos, by id. */
export async function videosFrom(env, sdk = blob, now = Date.now()) {
  if (!env.BLOB_STORE_ID && !env.BLOB_READ_WRITE_TOKEN) return {};
  if (links && now - links.at < HOUR) return links.videos;
  try {
    const { blobs } = await sdk.list({ prefix: VIDEOS, limit: 200 });
    const until = now + 6 * HOUR;
    const token = await sdk.issueSignedToken({ pathname: "*", operations: ["get"], validUntil: until });
    const videos = {};
    for (const b of blobs) {
      const id = b.pathname.slice(VIDEOS.length).match(/^([a-z0-9-]+)\.mp4$/)?.[1];
      if (id) videos[id] = (await sdk.presignUrl(token, { operation: "get", pathname: b.pathname, access: "private", validUntil: until })).presignedUrl;
    }
    links = { at: now, videos };
  } catch (e) {
    console.error("[flava] videos", e.message);
  }
  return links?.videos ?? {};
}

async function uploadLink(id, env, sdk, now) {
  if (!env.BLOB_STORE_ID && !env.BLOB_READ_WRITE_TOKEN) return [503, { error: "Storage isn't connected yet." }];
  if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id)) return [400, { error: "Give the video its id from the plan." }];
  const pathname = `${VIDEOS}${id}.mp4`;
  const limits = { allowedContentTypes: ["video/mp4"], maximumSizeInBytes: 200 * 1024 * 1024 };
  const token = await sdk.issueSignedToken({ pathname, operations: ["put"], validUntil: now + HOUR, ...limits });
  links = null;
  return [200, { url: (await sdk.presignUrl(token, { operation: "put", pathname, access: "private", addRandomSuffix: false, allowOverwrite: true, ...limits })).presignedUrl }];
}

// ---------------------------------------------------------------- the sealed plan

let opened = null;
/** The plan Archive sealed, opened with the key from the private link. Null when the key doesn't fit. */
export function planFrom(dataKey, sealed) {
  if (typeof dataKey !== "string" || !/^[0-9a-f]{64}$/.test(dataKey)) return null;
  if (!sealed && opened?.key === dataKey) return opened.plan;
  try {
    const b = sealed || readFileSync(new URL("../dashboard/data.enc", import.meta.url));
    const d = createDecipheriv("aes-256-gcm", Buffer.from(dataKey, "hex"), b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(-16));
    const plan = JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8"));
    if (!sealed) opened = { key: dataKey, plan };
    return plan;
  } catch { return null; }
}

// ---------------------------------------------------------------- Postiz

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
  return { id: String(p.id), at: at.toISOString(), state: STATES[p.state], title: caption.split("\n")[0].slice(0, 90) || "Post", caption, url: link(p.releaseURL, /(^|\.)instagram\.com$/), mp4: /\.mp4$/i.test(media || "") ? link(media, /^uploads\.postiz\.com$/) : null };
}

async function postiz(env, path, init, fetchImpl) {
  const r = await fetchImpl(`${POSTIZ}${path}`, { ...init, headers: { Authorization: env.POSTIZ_API_KEY, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(`postiz ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

let kept = null;
/** Two months back to two months ahead. Null when Postiz isn't connected or doesn't answer and nothing is kept. */
export async function postsFrom(env, fetchImpl = fetch, now = Date.now(), fresh = false) {
  if (!env.POSTIZ_API_KEY) return null;
  if (!fresh && kept && now - kept.at < POSTS_MS) return kept.posts;
  try {
    const iso = (d) => new Date(now + d * 24 * HOUR).toISOString().slice(0, 19);
    const data = await postiz(env, `/posts?startDate=${iso(-62)}&endDate=${iso(62)}`, {}, fetchImpl);
    kept = { at: now, posts: (Array.isArray(data) ? data : data?.posts || []).flatMap((p) => postOf(p) ?? []) };
  } catch (e) {
    console.error("[flava] posts", e.message);
    if (fresh) throw e;
  }
  return kept?.posts ?? null;
}

const nyDate = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
/** "2027-01-02" at "12:15" in New Jersey, as a time. */
export function nyTime(date, time) {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const shown = Date.parse(`${new Date(guess).toLocaleString("sv-SE", { timeZone: NY }).replace(" ", "T")}Z`);
  return guess + (guess - shown);
}
/** The day in the plan, or the next open posting time once that day has passed. Never a day that already has a post. */
export function slotFor(item, plan, state, posts, now) {
  const soon = now + 20 * 60_000;
  const planned = item.post ? nyTime(item.post, item.postTime) : 0;
  const busy = new Set([...posts.filter((p) => p.state !== "draft").map((p) => nyDate(Date.parse(p.at))), ...plan.review.filter((r) => r.id !== item.id && r.post && state[`d:${r.id}`]?.s !== "x").map((r) => (state[`p:${r.id}`]?.at ? nyDate(Date.parse(state[`p:${r.id}`].at)) : r.post))]);
  if (planned > soon && !busy.has(item.post)) return planned;
  for (let i = 0; i < 90; i++) {
    const date = nyDate(Math.max(now, planned) + i * 24 * HOUR);
    const slot = plan.slots.find((s) => s.dow === new Date(`${date}T12:00:00Z`).getUTCDay());
    if (slot && !busy.has(date) && nyTime(date, slot.time) > soon) return nyTime(date, slot.time);
  }
  return null;
}
const html = (t) => t.split("\n").map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("");
const same = (a, b) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Makes the queue match the decision on one finished reel. Answers with the new state, or null when there was nothing to do. */
export async function queue(id, plan, store, env, fetchImpl, now) {
  const item = plan?.review.find((r) => r.id === id);
  if (!item?.media || !item.caption || !env.POSTIZ_API_KEY) return null;
  const mark = `p:${id}`;
  let job = null;
  // Claim it first, so two taps or two phones can't queue it twice.
  let state = await store.update((s) => {
    job = null;
    const p = s[mark];
    if (p?.busy && now - p.busy < 2 * 60_000) return false;
    const yes = s[`d:${id}`]?.s === "approved";
    if (yes && p?.id) return false;
    if (yes && p?.failed && now - p.failed < 10 * 60_000) return false;
    if (!yes && !p) return false;
    if (!yes && p.at && Date.parse(p.at) <= now) return false; // already posted
    job = { yes, was: p };
    if (!yes && !p.id) { delete s[mark]; job = null; return; }
    s[mark] = { ...p, busy: now };
  });
  if (!job) return null;
  let next = null;
  try {
    const posts = (await postsFrom(env, fetchImpl, now, true)) || [];
    if (job.yes) {
      const there = posts.find((p) => p.state !== "draft" && p.state !== "error" && same(p.caption, item.caption));
      if (there) next = { id: there.id, at: there.at };
      else {
        const at = slotFor(item, plan, state, posts, now);
        if (!at) throw new Error("no open posting time");
        const made = await postiz(env, "/posts", { method: "POST", body: JSON.stringify({ type: "schedule", date: new Date(at).toISOString(), shortLink: false, tags: [], posts: [{ integration: { id: FLAVA_CHANNEL }, value: [{ content: html(item.caption), image: [item.media] }], settings: { __type: "instagram-standalone", post_type: "post", is_trial_reel: false, collaborators: [] } }] }) }, fetchImpl);
        const post = (Array.isArray(made) ? made[0] : made)?.postId;
        if (!post) throw new Error("postiz gave no post id");
        next = { id: String(post), at: new Date(at).toISOString() };
      }
    } else if (posts.some((p) => p.id === job.was.id && p.state === "published")) next = { id: job.was.id, at: job.was.at };
    else await postiz(env, `/posts/${encodeURIComponent(job.was.id)}`, { method: "DELETE" }, fetchImpl).catch((e) => { if (e.message !== "postiz 404") throw e; });
    kept = null;
  } catch (e) {
    console.error("[flava] queue", id, e.message);
    next = job.yes ? { failed: now } : { id: job.was.id, at: job.was.at };
  }
  state = await store.update((s) => { if (next) s[mark] = next; else delete s[mark]; });
  // The decision changed while this was talking to Postiz: match it again.
  if ((state[`d:${id}`]?.s === "approved") !== job.yes) return (await queue(id, plan, store, env, fetchImpl, now)) || state;
  return state;
}

// ---------------------------------------------------------------- requests

export async function handle({ method, proof, dataKey, uploadKey, body }, env = process.env, deps = {}) {
  if (method === "PUT") return allowed(uploadKey, deps.uploadFingerprint ?? UPLOAD_FINGERPRINT) ? uploadLink(body?.video, env, deps.sdk || blob, deps.now || Date.now()) : [401, { error: "This needs Archive's upload key." }];
  if (!allowed(proof, deps.fingerprint)) return [401, { error: "This needs the private link." }];
  const { sdk = blob, now = Date.now() } = deps;
  const fetchImpl = deps.fetch || fetch;
  const store = storeFrom(env, sdk);
  const plan = planFrom(dataKey, deps.sealed);
  if (method === "GET") {
    let [state, videos] = await Promise.all([store ? store.all() : {}, videosFrom(env, sdk, now)]);
    // Approved before Postiz was connected, or while it was down.
    const late = store && env.POSTIZ_API_KEY && plan?.review.find((r) => r.media && ((state[`d:${r.id}`]?.s === "approved" && !state[`p:${r.id}`]?.id) || (state[`d:${r.id}`]?.s !== "approved" && state[`p:${r.id}`])));
    if (late) state = (await queue(late.id, plan, store, env, fetchImpl, now)) || state;
    return [200, { store: !!store, state, videos, queue: !!env.POSTIZ_API_KEY, posts: await postsFrom(env, fetchImpl, now) }];
  }
  if (method !== "POST") return [405, { error: "Not something this can do." }];
  if (!store) return [503, { error: "Saving isn't connected yet." }];
  const { key, value } = body && typeof body === "object" ? body : {};
  if (typeof key !== "string" || !KEY.test(key)) return [400, { error: "That can't be saved here." }];
  const gone = value === null || value === undefined;
  if (!gone && JSON.stringify(value).length > MAX_VALUE) return [400, { error: "That's too long. Keep it under 1,000 characters." }];
  let state = await store.update((s) => {
    if (gone) { if (!(key in s)) return false; delete s[key]; return; }
    if (!(key in s) && Object.keys(s).length >= MAX_ITEMS) throw new Problem(409, "The dashboard is full. Tell Archive.");
    s[key] = value;
  });
  if (key.startsWith("d:")) state = (await queue(key.slice(2), plan, store, env, fetchImpl, now)) || state;
  return [200, { ok: true, state }];
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  try {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
    const [status, out] = await handle({ method: req.method, proof: req.headers["x-flava-proof"], dataKey: req.headers["x-flava-data"], uploadKey: req.headers["x-flava-upload"], body });
    res.status(status).json(out);
  } catch (e) {
    if (!e.status) console.error("[flava]", e.message);
    res.status(e.status || 502).json({ error: e.status ? e.message : "That didn't save. Try again." });
  }
}
