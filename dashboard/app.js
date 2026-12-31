// Shane's dashboard: review what Archive made, see when it posts, plan cook days, pick what to cook.
// The planner follows Sequence's: a month of work days, the chosen day beside it, a shot list and a teleprompter.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const DAY = 86_400_000;
const NY = "America/New_York";
const add = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dow = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nice = (iso, o = { weekday: "long", month: "long", day: "numeric" }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...o });
const short = (iso) => nice(iso, { month: "short", day: "numeric" });
const nyDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const nyTime = (d) => new Intl.DateTimeFormat("en-US", { timeZone: NY, hour: "numeric", minute: "2-digit" }).format(d);
const clock = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(Math.round(m) % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;
const today = () => nyDate(new Date());
const many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ICON = {
  review: '<path d="M4 5h16v11H9l-5 4z"/><path d="m9 10.5 2 2 4-4"/>', calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  planner: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>', cook: '<path d="M4 11h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM2 11h20M9 7V4M15 7V4"/>', down: '<path d="m6 9 6 6 6-6"/>', play: '<path d="M7 4v16l13-8z" fill="currentColor"/>', left: '<path d="m15 5-7 7 7 7"/>', right: '<path d="m9 5 7 7-7 7"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

let D = null; // the opened plan
let proof = "";
let dataKey = ""; // lets the server read the same sealed plan, so it knows what to queue
const LOCAL = "flava:decisions";
const KEYNAME = "flava:key";
const S = { asked: false, store: false, queue: false, state: {}, posts: null, videos: {}, saving: new Set() };
const ui = { month: null, day: null, kind: "all", cook: null };
const keep = { read: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, write: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
const get = (k) => S.state[k];

// ---------------------------------------------------------------- opening and saving

const bytes = (s) => new TextEncoder().encode(s);
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(s)));
async function unlock(key) {
  const file = await fetch("/dashboard/data.enc", { cache: "no-cache" });
  if (!file.ok) throw new Error("offline");
  const sealed = new Uint8Array(await file.arrayBuffer());
  const raw = await sha(`flava-data:${key}`);
  const k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.slice(0, 12) }, k, sealed.slice(12)); } catch { throw new Error("wrong"); }
  const hex = (a) => [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
  proof = hex(await sha(`flava-api:${key}`));
  dataKey = hex(raw);
  return JSON.parse(new TextDecoder().decode(plain));
}
const api = (method, body) => fetch("/api/flava", { method, headers: { "x-flava-proof": proof, "x-flava-data": dataKey, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
const localState = () => { try { return JSON.parse(keep.read(LOCAL)) || {}; } catch { return {}; } };

async function sync() {
  let r;
  try { const res = await api("GET"); if (!res.ok) throw 0; r = await res.json(); } catch { const first = !S.asked; S.asked = true; return first; }
  const first = !S.asked;
  S.asked = true;
  if (S.saving.size) return false;
  const before = JSON.stringify([S.store, S.queue, S.state, S.posts]);
  S.store = !!r.store;
  S.queue = !!r.queue;
  S.videos = r.videos || {};
  S.posts = Array.isArray(r.posts) ? r.posts : null;
  if (S.store) {
    // Anything tapped before saving was connected goes up once.
    const mine = localState();
    const missing = Object.entries(mine).filter(([k]) => !(k in r.state));
    S.state = { ...r.state, ...Object.fromEntries(missing) };
    let all = true;
    for (const [key, value] of missing) {
      const saved = await api("POST", { key, value }).then((x) => (x.ok ? x.json() : null), () => null);
      if (saved?.state) S.state = { ...Object.fromEntries(missing), ...saved.state }; else all = false;
    }
    if (all) keep.write(LOCAL, null);
  }
  return first || before !== JSON.stringify([S.store, S.queue, S.state, S.posts]);
}

/** Saves one decision. It shows right away, and goes back if it couldn't be saved. */
async function put(key, value, said) { // `said` is the message, or a function that writes it once it's saved
  const old = S.state[key];
  if (value === null) delete S.state[key]; else S.state[key] = value;
  render();
  if (!S.store) { keep.write(LOCAL, JSON.stringify(S.state)); if (said) toast(typeof said === "function" ? said() : said); return true; }
  S.saving.add(key);
  const r = await api("POST", { key, value }).catch(() => null);
  S.saving.delete(key);
  if (r?.ok) {
    const now = await r.json().catch(() => null);
    if (now?.state && !S.saving.size) { S.state = now.state; render(); if (key.startsWith("d:")) void sync().then((moved) => moved && !dialog.open && render()); }
    if (said) toast(typeof said === "function" ? said() : said);
    return true;
  }
  if (old === undefined) delete S.state[key]; else S.state[key] = old;
  render();
  toast((await r?.json().catch(() => null))?.error || "That didn't save. Check your connection and try again.");
  return false;
}
let toastTimer;
function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("on"), 2600); }

// ---------------------------------------------------------------- what the decisions make of the plan

const rec = (id) => D.recs.find((r) => r.id === id);
const cookOf = (id) => { if (get(`rm:${id}`)) return null; return get(`add:${id}`) || D.plan.cooks.find((c) => c.dishes.includes(id))?.id || null; };
const cooks = () => D.plan.cooks.map((c) => ({ ...c, date: get(`mv:${c.id}`) || c.date, dishes: D.recs.filter((r) => cookOf(r.id) === c.id) })).sort((a, b) => a.date.localeCompare(b.date));
/** Archive needs about a week to cut a dish. One without a voice day of its own goes to the first day after that with room. */
function voices() {
  const all = D.plan.voices.map((v) => ({ ...v, date: get(`mv:${v.id}`) || v.date, items: v.items.filter((i) => !rec(i) || cookOf(i)) })).sort((a, b) => a.date.localeCompare(b.date));
  const has = new Set(all.flatMap((v) => v.items));
  for (const c of cooks()) for (const d of c.dishes) if (!has.has(d.id)) all.find((v) => v.date >= add(c.date, 8) && v.items.length < 4)?.items.push(d.id);
  return all.filter((v) => v.items.length);
}
const nameOf = (id) => D.voice[id]?.title || rec(id)?.title || "";
const status = (id) => get(`d:${id}`)?.s || "pending";
/** When an approved reel goes up, once it's in the queue. */
const queued = (id) => { const p = get(`p:${id}`); return p?.id && p.at ? new Date(p.at) : null; };
const when = (d) => `${nice(nyDate(d), { weekday: "short", month: "short", day: "numeric" })} at ${nyTime(d)}`;
const goes = (r) => { const q = queued(r.id); const s = status(r.id); return !r.post ? "No sound yet" : q ? `${q < new Date() ? "Posted" : "Posts"} ${when(q)}` : s === "approved" ? "Approved. Archive is putting it in the queue" : s === "x" ? "Won't be posted" : r.post >= today() ? `Posts ${nice(r.post, { weekday: "short", month: "short", day: "numeric" })} if you approve` : "Posts on the next open day if you approve"; };
const pending = () => D.review.filter((r) => status(r.id) === "pending").length;
/** Everything on the posting calendar: what Postiz has, then the days Archive proposes. */
function posts() {
  const known = new Map([...D.posts.map((p) => [p.id, p]), ...D.review.filter((r) => get(`p:${r.id}`)?.id).map((r) => [get(`p:${r.id}`).id, { title: r.title, poster: r.poster, video: S.videos[r.id] ? { mp4: S.videos[r.id] } : null }])]);
  const live = S.posts ? [...S.posts.map((p) => ({ ...p, ...(known.has(p.id) ? { title: known.get(p.id).title, poster: known.get(p.id).poster, video: known.get(p.id).video, views: known.get(p.id).views } : { video: p.mp4 ? { mp4: p.mp4 } : null }) })), ...D.posts.filter((p) => p.dateOnly)] : D.posts;
  // Queued a moment ago, or Postiz isn't answering: show it from what was saved.
  const seen = new Set(live.map((p) => p.id));
  const fresh = D.review.filter((r) => queued(r.id) && !seen.has(get(`p:${r.id}`).id) && queued(r.id) > new Date()).map((r) => ({ id: get(`p:${r.id}`).id, at: get(`p:${r.id}`).at, state: "scheduled", ...known.get(get(`p:${r.id}`).id), caption: r.caption }));
  const real = [...live, ...fresh].map((p) => { const d = new Date(p.at); return { ...p, date: nyDate(d), time: p.dateOnly ? "" : nyTime(d) }; });
  const taken = new Set(real.map((p) => p.date));
  const ideas = D.proposed.filter((p) => p.date >= today() && !taken.has(p.date) && !queued(p.item) && status(p.item) !== "x" && (!rec(p.item) || cookOf(p.item))).map((p) => ({ ...p, id: `plan-${p.item}`, state: "proposed", approved: status(p.item) === "approved" }));
  return [...real, ...ideas].sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- review

function reviewView() {
  const done = D.review.filter((r) => r.kind === "Finished reel");
  const cuts = D.review.filter((r) => r.kind !== "Finished reel");
  const n = pending();
  return `<header class="head"><div><h1>Review</h1><p>${n ? `${many(n, "video")} ${n === 1 ? "needs" : "need"} your yes or no. Every tap saves.` : "You're all caught up. New videos show up here."}</p></div></header>
  ${group("Finished reels", "Approve one and it goes up on the day shown.", done)}
  ${group("Cuts waiting for your voice", "Watch the order of the shots. Once you approve, record your voice from the Planner.", cuts)}`;
}
const group = (title, text, items) => `<section class="group"><header><h2>${title}</h2><p>${text}</p></header><div class="cards">${items.map(reviewCard).join("")}</div></section>`;
const statusTag = (s) => ({ pending: '<span class="tag wait">Needs you</span>', approved: '<span class="tag ok">Approved</span>', x: '<span class="tag no">Not this one</span>' })[s];
function decide(r) {
  const s = status(r.id);
  return `<button class="btn ${s === "pending" ? "main" : ""}" data-act="decide" data-id="${r.id}" data-to="approved" aria-pressed="${s === "approved"}">${s === "approved" ? "Approved" : "Approve"}</button><button class="btn x-btn" data-act="decide" data-id="${r.id}" data-to="x" aria-pressed="${s === "x"}" aria-label="Don't use: ${esc(r.title)}">✕</button>`;
}
function reviewCard(r) {
  const note = get(`n:${r.id}`);
  return `<article class="card rev ${status(r.id)}"><button class="cover" data-act="watch" data-id="${r.id}" aria-label="Watch ${esc(r.title)}"><img src="${r.poster}" alt=""><span class="play">${icon("play")}${esc(r.length)}</span></button>
  <div class="body"><div>${statusTag(status(r.id))}</div><h3>${esc(r.title)}</h3><p class="small soft">${goes(r)}</p>${note ? `<p class="small">Your note: ${esc(note)}</p>` : ""}</div>
  <div class="acts">${decide(r)}</div><button class="linkish change" data-act="change" data-id="${r.id}">${note ? "Edit your note" : "Ask for a change"}</button></article>`;
}
const player = (r) => S.videos[r.id] ? `<video src="${esc(S.videos[r.id])}" poster="${r.poster}" controls playsinline autoplay preload="auto"></video>` : r.video ? `<iframe src="${esc(r.video.embed)}" title="${esc(r.title)}" allow="autoplay; fullscreen" allowfullscreen></iframe>` : '<p class="empty">This video is still loading. Close it and try again in a moment.</p>';
function openVideo(id) {
  const r = D.review.find((x) => x.id === id);
  show(`<button class="btn close" data-act="close" aria-label="Close">✕</button><div class="dl"><div class="vid" data-vid="${id}">${player(r)}</div>
  <div class="info"><h2 id="dialog-title">${esc(r.title)}</h2><div data-tag>${statusTag(status(id))}</div><p class="soft">${esc(r.note)}</p>${r.post ? `<p data-when><b>${goes(r)}</b></p>` : ""}${r.caption ? `<div><p class="sub">Caption</p><p class="caption">${esc(r.caption)}</p></div>` : ""}
  <div class="rev"><div class="acts" style="padding:0" data-decide>${decide(r)}</div></div><button class="linkish" data-act="change" data-id="${id}">Ask for a change</button>${r.video ? `<a class="small soft" href="${esc(r.video.open)}" target="_blank" rel="noopener noreferrer">Video not playing? Open it in Drive</a>` : ""}</div></div>`);
}
function openChange(id) {
  const r = D.review.find((x) => x.id === id);
  show(`<form class="simple" data-form="change" data-id="${id}"><h2 id="dialog-title">What should change?</h2><p class="soft">${esc(r.title)}. Archive sees this note on the video.</p><label for="note">Your note</label><textarea id="note" maxlength="1000" placeholder="For example: cut the part where I drop the spoon">${esc(get(`n:${id}`) || "")}</textarea><div class="plan-row"><button class="btn main" type="submit">Save note</button><button class="btn" type="button" data-act="close">Cancel</button></div></form>`);
  $("#note").focus();
}

// ---------------------------------------------------------------- calendar

function calendarView() {
  const all = posts();
  const months = [...new Set([...all.map((p) => p.date.slice(0, 7)), today().slice(0, 7)])].sort();
  const next = all.find((p) => p.date >= today() && p.state !== "published");
  ui.month ||= (next?.date || today()).slice(0, 7);
  const first = `${ui.month}-01`;
  const start = add(first, -dow(first));
  const last = new Date(Date.UTC(+ui.month.slice(0, 4), +ui.month.slice(5), 0)).toISOString().slice(0, 10);
  const mine = all.filter((p) => p.date.startsWith(ui.month));
  const queued = all.filter((p) => p.state === "scheduled").length;
  const cells = Array.from({ length: Math.ceil((dow(first) + +last.slice(8)) / 7) * 7 }, (_, i) => add(start, i));
  const narrow = innerWidth < 760;
  const chip = (p) => `<button class="post ${p.state}" data-act="post" data-id="${esc(p.id)}"><small>${narrow ? `${nice(p.date, { weekday: "short", month: "short", day: "numeric" })}` : ""}${narrow && p.time ? "<br>" : ""}${esc(p.time)}${p.approved ? `${p.time ? ", " : ""}approved` : ""}</small><span>${esc(p.title)}</span></button>`;
  return `<header class="head"><div><h1>Calendar</h1><p>${queued ? `${many(queued, "post")} in the queue.` : "Nothing is in the queue yet. The dashed days are when we want to post, once you approve."} Times are New Jersey time.</p></div>
  <div class="monthnav"><button class="btn" data-act="month" data-to="-1" aria-label="Month before" ${ui.month <= months[0] ? "disabled style='cursor:default'" : ""}>${icon("left")}</button><h2 aria-live="polite">${nice(first, { month: "long", year: "numeric" })}</h2><button class="btn" data-act="month" data-to="1" aria-label="Month after" ${ui.month >= months.at(-1) ? "disabled style='cursor:default'" : ""}>${icon("right")}</button></div></header>
  <ul class="legend"><li><span class="sw proposed"></span>Planned, needs your okay or your voice</li><li><span class="sw scheduled"></span>In the queue</li><li><span class="sw published"></span>Posted</li>${mine.some((p) => p.state === "error") ? '<li><span class="sw error"></span>Didn\'t post. Archive is on it</li>' : ""}</ul>
  ${narrow ? `<div class="agenda">${mine.map(chip).join("") || '<p class="card empty">Nothing this month.</p>'}</div>` : `<div class="dow" aria-hidden="true">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<span>${d}</span>`).join("")}</div><div class="month">${cells.map((iso) => (iso.startsWith(ui.month) ? `<div class="cday ${iso === today() ? "today" : ""}"><span class="d num">${+iso.slice(8)}${iso === today() ? " Today" : ""}</span>${mine.filter((p) => p.date === iso).map(chip).join("")}</div>` : '<div class="cday out"></div>')).join("")}</div>`}
  <p class="small soft" style="margin-top:16px">${S.posts ? "Live from the posting queue." : `Posts as of ${short(nyDate(new Date(D.asOf)))}, ${nyTime(new Date(D.asOf))}.`}</p>`;
}
function openPost(id) {
  const p = posts().find((x) => x.id === id);
  if (!p) return;
  if (p.state === "proposed") {
    const r = D.review.find((x) => x.id === p.item);
    const v = voices().find((x) => x.items.includes(p.item));
    if (r && r.post) return openVideo(r.id);
    const c = cooks().find((x) => x.dishes.some((d) => d.id === p.item));
    return show(`<button class="btn close" data-act="close" aria-label="Close">✕</button><div class="simple"><h2 id="dialog-title" style="padding-right:44px">${esc(p.title)}</h2><p>We want to post this on <b>${nice(p.date)}</b> at ${p.time}.</p><dl class="facts" style="font-size:15px">${c ? `<dt>Film</dt><dd>${nice(c.date)}</dd>` : "<dt>Film</dt><dd>Done</dd>"}${v ? `<dt>Voice</dt><dd>${get(`vo:${p.item}`) ? "Recorded" : nice(v.date)}</dd>` : ""}</dl><a class="btn main" href="#planner" data-act="close">Open the Planner</a></div>`);
  }
  show(`<button class="btn close" data-act="close" aria-label="Close">✕</button><div class="dl"><div class="vid">${p.video?.mp4 ? `<video src="${esc(p.video.mp4)}" ${p.poster ? `poster="${p.poster}"` : ""} controls playsinline preload="metadata"></video>` : '<p class="empty">No preview for this one.</p>'}</div><div class="info"><h2 id="dialog-title">${esc(p.title)}</h2><p>${{ published: "Posted", scheduled: "Goes up", error: "Should have gone up", draft: "Draft for" }[p.state]} ${nice(p.date)}${p.time ? ` at ${p.time}` : ""}</p>${p.views ? `<p><b>${p.views.toLocaleString("en-US")} views</b> <span class="soft">as of ${short(nyDate(new Date(D.asOf)))}</span></p>` : ""}${p.caption ? `<p class="caption">${esc(p.caption)}</p>` : ""}${p.url ? `<a class="btn" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">See it on Instagram</a>` : ""}</div></div>`);
}

// ---------------------------------------------------------------- planner

/** When the light changes in north Jersey, in minutes after midnight. NOAA's short formula. */
function sun(iso) {
  const [lat, lon] = [40.73, -74.17];
  const n = (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(+iso.slice(0, 4), 0, 1)) / DAY;
  const g = (2 * Math.PI / 365) * (n + 0.25);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const rad = Math.PI / 180;
  const noon = new Date(`${iso}T17:00:00Z`);
  const off = Math.round((Date.parse(noon.toLocaleString("en-US", { timeZone: NY }) + " UTC") - noon.getTime()) / 60000);
  const at = (alt) => 720 - 4 * lon - eq + (4 * Math.acos((Math.sin(alt * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec)))) / rad + off;
  return { golden: at(6), sunset: at(-0.833), dark: at(-6) };
}
function light(c) {
  const s = sun(c.date);
  if (c.to <= s.golden) return `<p class="small soft">Daylight the whole time. The sun sets at ${clock(s.sunset)}. Film on the window side: the kitchen lights turn the food yellow.</p>`;
  const part = (a, b) => Math.max(0, ((Math.min(b, c.to) - Math.max(a, c.from)) / (c.to - c.from)) * 100);
  return `<div><div class="lightbar" aria-hidden="true"><span style="width:${part(0, s.golden)}%;background:#cfdcff"></span><span style="width:${part(s.golden, s.sunset)}%;background:#ff7a14"></span><span style="width:${part(s.sunset, s.dark)}%;background:#4f78d6"></span><span style="width:${part(s.dark, 1440)}%;background:#1b2650"></span></div><p class="small soft">Sun sets at ${clock(s.sunset)}. Film the food first, while there's window light.</p></div>`;
}
const days = () => { const [c, v] = [cooks(), voices()]; const p = posts(); return Array.from({ length: D.plan.weeks * 7 }, (_, i) => { const iso = add(D.plan.from, i); return { iso, cook: c.find((x) => x.date === iso), voice: v.find((x) => x.date === iso), post: p.find((x) => x.date === iso) }; }); };
const works = (d) => !!(d.cook || d.voice);
const refsOf = (c) => c.dishes.flatMap((d) => (d.ref ? [d.ref] : []));
const refCard = (r) => `<li><div class="reframe"><iframe loading="lazy" src="https://www.instagram.com/reel/${esc(r.id)}/embed/" title="Reel by @${esc(r.creator)}" allow="encrypted-media; fullscreen" scrolling="no"></iframe></div><p><b>@${esc(r.creator)}</b></p><p class="soft">${esc(r.stat)}</p><p>${esc(r.take)}</p><a href="https://www.instagram.com/reel/${esc(r.id)}/" target="_blank" rel="noopener noreferrer">Open on Instagram</a></li>`;
const hook = (d) => `<dl class="facts"><dt>Opens on</dt><dd>${esc(d.hook.open)}</dd><dt>On screen</dt><dd>${esc(d.hook.screen)}</dd><dt>Say first</dt><dd>${esc(d.hook.say)}</dd></dl>`;
const ready = (id) => D.scripts[id];
const length = (s) => `About ${Math.round(s / 5) * 5} seconds`;

function moveBox(e, what) {
  const used = new Set([...cooks(), ...voices()].filter((x) => x.id !== e.id && x.id[0] === e.id[0]).map((x) => x.date));
  const opts = days().map((d) => d.iso).filter((iso) => iso === e.date || (iso >= today() && !used.has(iso)));
  return `<div><label class="sub" for="mv-${e.id}" style="display:block">${what}</label><select id="mv-${e.id}" data-move="${e.id}">${opts.map((o) => `<option value="${o}" ${o === e.date ? "selected" : ""}>${nice(o, { weekday: "short", month: "short", day: "numeric" })}</option>`).join("")}</select></div>`;
}
/** Says so when a moved day runs into what comes after it. */
function clash(c) {
  const v = voices().filter((x) => x.items.some((i) => c.dishes.some((d) => d.id === i)) && x.date <= c.date)[0];
  return v ? `<p class="notice">This is on or after its voiceover on ${short(v.date)}. Move that day too, or Archive will.</p>` : "";
}
function panel(d) {
  const { cook: c, voice: v, post: p } = d;
  const done = c ? ticks(c).done : 0;
  return `<aside class="card panel" aria-label="Selected day"><h2 aria-live="polite">${nice(d.iso)}</h2>
  ${c ? `<section style="display:grid;gap:16px"><div class="phead film"><h3>Cook and film ${many(c.dishes.length, "dish").replace("dishs", "dishes")}</h3><p>${clock(c.from)} to ${clock(c.to)}, your kitchen</p></div>${clash(c)}${light(c)}
    ${c.dishes.length ? `<a class="btn main wide" href="#cook-${c.id}">${done ? `Open the shot list, ${done} filmed` : "Open the shot list"}</a><div>${c.dishes.map((x) => `<div class="dish"><h3><button class="titlebtn" data-act="dish" data-id="${x.id}">${esc(x.title)}</button></h3><p class="small soft">${x.shots.length} shots. ${length(D.scripts[x.id].seconds)}${x.ref ? `. From @${esc(x.ref.creator)}` : ""}</p>${hook(x)}<div class="two-btn"><button class="btn" data-act="dish" data-id="${x.id}">Script and shots</button><button class="btn" data-act="read" data-id="${x.id}">Teleprompter</button></div><details class="why" data-keep="why-${x.id}"><summary>Why this reel${icon("down")}</summary><div><p>${esc(x.why)}</p><p class="soft">Sells: ${esc(x.sells)}</p></div></details><button class="linkish" data-act="off" data-id="${x.id}">Take it off this day</button></div>`).join("")}</div>
    <div><p class="sub">Shopping list</p><ul class="buy">${[...new Set(c.dishes.flatMap((x) => x.buy))].map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div>${refsOf(c).length ? `<div><p class="sub">Reels to learn from</p><ul class="refs">${refsOf(c).map(refCard).join("")}</ul></div>` : ""}` : `<p>Nothing to cook yet.</p><a class="btn main" href="#ideas">Pick a dish</a>`}${moveBox(c, "Move this cook day")}</section>` : ""}
  ${v ? `<section style="display:grid;gap:16px"><div class="phead voice"><h3>Record ${many(v.items.length, "voiceover")}</h3><p>About ${v.items.length * 10} minutes, somewhere quiet</p></div><p class="small soft">One voice memo for each recipe. Leave a second or two between lines, then send them to Archive.</p><div>${v.items.map((i) => `<div class="vo"><h3>${esc(nameOf(i))}</h3>${D.voice[i]?.need ? `<p class="small soft">${esc(D.voice[i]?.need)}</p>` : ""}${readBtn(i)}</div>`).join("")}</div>${moveBox(v, "Move this voice day")}</section>` : ""}
  ${!works(d) ? `<p class="soft">Nothing to cook or record.</p>` : ""}${p ? `<p class="small"><span class="soft">Posting:</span> ${esc(p.title)}${p.time ? `, ${p.time}` : ""}</p>` : ""}</aside>`;
}
const readBtn = (i) => `<div class="plan-row" style="margin-top:9px;grid-template-columns:${ready(i) ? "1fr auto" : "auto"};justify-content:start">${ready(i) ? `<button class="btn" data-act="read" data-id="${i}">Teleprompter</button>` : ""}<button class="btn" data-act="voiced" data-id="${i}" aria-pressed="${!!get(`vo:${i}`)}">${get(`vo:${i}`) ? "Recorded" : "Mark recorded"}</button></div>`;

function plannerView() {
  const all = days();
  const width = $("#view").clientWidth || 1000;
  const [list, beside] = [width < 640, width >= 940];
  const now = all.find((d) => d.iso === today());
  const day = all.find((d) => d.iso === ui.day) || (now && works(now) ? now : all.find((d) => works(d) && d.iso >= today()) || all[0]);
  const at = all.indexOf(day);
  const after = beside ? -1 : list ? at : at + 6 - (at % 7);
  const cols = Array.from({ length: 7 }, (_, w) => (all.some((d, i) => i % 7 === w && works(d)) ? "minmax(0,1.7fr)" : all.some((d, i) => i % 7 === w && d.post) ? "minmax(0,1fr)" : "minmax(0,.55fr)")).join(" ");
  const notes = D.plan.notes.filter((n) => n.date >= today());
  const fresh = ranked().filter((r) => !cookOf(r.id) && get(`rec:${r.id}`) !== "pass").slice(0, 6);
  const cell = (d, i) => {
    const num = list ? nice(d.iso, { weekday: "short", month: "short", day: "numeric" }) : i === 0 || d.iso.endsWith("-01") ? short(d.iso) : String(+d.iso.slice(8));
    const label = `<span class="d num ${d.iso === today() ? "now" : ""}">${num}${d.iso === today() ? "<em>Today</em>" : ""}</span>`;
    const goes = d.post ? `<span class="goes">Posts: <b>${esc(d.post.title)}</b></span>` : "";
    if (!works(d)) return list && !d.post ? "" : `<div class="pcell"><div class="pday">${label}<span>${goes}</span></div></div>`;
    return `<div class="pcell" data-peek="${d.cook ? d.iso : ""}"><button class="pday" data-act="day" data-id="${d.iso}" aria-pressed="${d === day}" aria-label="${nice(d.iso)}: ${[d.cook && `cook ${d.cook.dishes.map((x) => x.title).join(" and ")}`, d.voice && `record ${many(d.voice.items.length, "voiceover")}`].filter(Boolean).join(", ")}">${label}<span>${d.cook ? `<span class="block film"><b>Cook ${d.cook.dishes.length}</b>${d.cook.dishes.map((x) => `<span style="display:block">${esc(x.title)}</span>`).join("") || "Pick a dish"}</span>` : ""}${d.voice ? `<span class="block voice"><b>Record ${d.voice.items.length}</b>${d.voice.items.map((x) => `<span style="display:block">${esc(nameOf(x))}</span>`).join("")}</span>` : ""}${goes}</span></button></div>`;
  };
  const toRead = voices().flatMap((v) => v.items.map((i) => ({ i, v }))).filter(({ i }) => !rec(i) && ready(i) && !get(`vo:${i}`));
  const later = cooks().filter((c) => c.date >= today()).map((c) => ({ c, items: c.dishes.filter((d) => !get(`vo:${d.id}`)) })).filter((x) => x.items.length);
  const loose = Object.keys(D.scripts).filter((i) => !rec(i) && !D.plan.voices.some((v) => v.items.includes(i)) && !get(`vo:${i}`));
  const row = (i, when) => `<li class="scriptrow"><div><h3>${esc(nameOf(i))}</h3><p class="small soft">${when}. ${length(D.scripts[i].seconds)}.${D.voice[i]?.need ? ` ${esc(D.voice[i]?.need)}` : ""}</p><p class="small">“${esc(D.scripts[i].lines[0][1])}”</p></div><button class="btn" data-act="read" data-id="${i}" aria-label="Open the teleprompter: ${esc(nameOf(i))}">Open teleprompter</button></li>`;
  return `<header class="head"><div><h1>Planner</h1><p>When to cook, and when to record your voice. Archive does the editing and the posting.</p></div><button class="btn" data-act="ics">Add these days to my calendar</button></header>
  <ul class="rules"><li><span class="sw film"></span><span><b>Cook on Sundays</b> <span class="soft">Two dishes in one afternoon</span></span></li><li><span class="sw voice"></span><span><b>Record on Mondays</b> <span class="soft">Two to four voice memos</span></span></li></ul>
  ${toRead.length || loose.length || later.length ? `<section class="card scripts"><h2>Scripts to record</h2><p class="soft small" style="margin:4px 0 14px">These are filmed and cut. They only need your voice, so do them before you cook anything new.</p><ul>${toRead.slice(0, 2).map(({ i, v }) => row(i, `Record ${short(v.date)}`)).join("")}</ul>${toRead.length > 2 || loose.length ? `<details class="why"><summary>${many(toRead.length - Math.min(2, toRead.length) + loose.length, "more script")}${icon("down")}</summary><ul>${toRead.slice(2).map(({ i, v }) => row(i, `Record ${short(v.date)}`)).join("")}${loose.map((i) => row(i, "No day yet")).join("")}</ul></details>` : ""}${later.length ? `<details class="why" data-keep="later"><summary>Scripts for your cook days, ${later.reduce((n, x) => n + x.items.length, 0)} ready${icon("down")}</summary>${later.map(({ c, items }) => `<h3 class="sub" style="margin:14px 0 6px">Cook ${short(c.date)}</h3><ul>${items.map((d) => row(d.id, `Film ${short(c.date)}`)).join("")}</ul>`).join("")}</details>` : ""}</section>` : ""}
  
  <div class="plan ${beside ? "beside" : ""}"><section><h2 style="margin-bottom:12px">${short(all[0].iso)} to ${short(all.at(-1).iso)}</h2>${list ? "" : `<div class="dow" style="grid-template-columns:${cols}" aria-hidden="true">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<span>${d}</span>`).join("")}</div>`}
  <div class="pgrid ${list ? "list" : ""}" ${list ? "" : `style="grid-template-columns:${cols}"`}>${all.map((d, i) => cell(d, i) + (i === after ? `<div class="under">${panel(day)}</div>` : "")).join("")}</div>
  ${notes.length ? `<div class="section"><h2>Also to do</h2><div class="two">${notes.map((n) => `<details class="todo"><summary><span>${short(n.date)}</span>${esc(n.title)}${icon("down")}</summary><div><p>${esc(n.text)}</p><ol>${n.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div></details>`).join("")}</div></div>` : ""}</section>${beside ? `<div class="panel-wrap">${panel(day)}</div>` : ""}</div>
  ${fresh.length ? `<section class="section" aria-labelledby="fresh"><div class="freshhead"><h2 id="fresh">Recommended, not planned yet</h2><a class="linkish" href="#ideas">See every idea</a></div><p class="soft small" style="margin:-6px 0 14px">Open one for its script and what to film, then add it to a cook day.</p><div class="freshes">${fresh.map(freshCard).join("")}</div></section>` : ""}`;
}
const freshCard = (r) => `<article class="card fresh"><button class="cover" data-act="dish" data-id="${r.id}" aria-label="Open the script and shots: ${esc(r.title)}">${r.ref ? `<span class="reframe"><iframe loading="lazy" tabindex="-1" src="https://www.instagram.com/reel/${esc(r.ref.id)}/embed/" title="" scrolling="no"></iframe></span>` : `<span class="reframe own"><b>${esc(r.hook.screen)}</b><small>From your own menu</small></span>`}</button><div><span class="tag">${kindOf(r)}</span><h3>${esc(r.title)}</h3><p class="small">“${esc(r.hook.say)}”</p><p class="small soft">${r.shots.length} shots. ${length(D.scripts[r.id].seconds)}</p><button class="btn" data-act="dish" data-id="${r.id}">Script and shots</button></div></article>`;

let peekTimer;
function peek(cell) {
  clearTimeout(peekTimer);
  $(".peek")?.remove();
  const c = cooks().find((x) => x.date === cell.dataset.peek);
  if (!c || innerWidth < 1100) return;
  const refs = refsOf(c);
  const el = document.createElement("div");
  el.className = "peek";
  el.innerHTML = `<h3>${refs.length ? `Reels to learn from` : "No reel to copy. This one is yours"}</h3>${refs.length ? `<ul class="refs">${refs.map(refCard).join("")}</ul>` : ""}`;
  document.body.append(el);
  const r = cell.getBoundingClientRect();
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  const left = r.right + w < innerWidth - 8 ? r.right - 6 : Math.max(8, r.left - w + 6);
  el.style.left = `${left + scrollX}px`;
  el.style.top = `${Math.max(8, Math.min(r.top, innerHeight - h - 8)) + scrollY}px`;
  el.onpointerenter = () => clearTimeout(peekTimer);
  el.onpointerleave = unpeek;
}
function unpeek() { clearTimeout(peekTimer); peekTimer = setTimeout(() => $(".peek")?.remove(), 140); }

// ---------------------------------------------------------------- one cook day, shot by shot

const ticks = (c) => { const all = c.dishes.flatMap((d) => d.shots.map((_, i) => `t:${d.id}:${i}`)); return { of: all.length, done: all.filter((k) => get(k)).length }; };
function shotsView(id) {
  const c = cooks().find((x) => x.id === id);
  const back = `<a class="linkish" href="#planner" style="display:inline-flex;align-items:center;gap:6px"><span style="width:16px;display:inline-block">${icon("left")}</span>Planner</a>`;
  if (!c || !c.dishes.length) return `${back}<p class="card empty">There's nothing to film that day yet.</p>`;
  const t = ticks(c);
  let n = 0;
  return `${back}<header class="head"><div><h1>${nice(c.date)}</h1><p>${many(c.dishes.length, "dish").replace("dishs", "dishes")} in ${t.of} shots, ${clock(c.from)} to ${clock(c.to)}. <b style="color:var(--fg)" role="status">${t.done} of ${t.of} filmed.</b></p></div></header>
  <div class="cookcols"><div class="shots">${c.dishes.map((d) => `<section class="card shotcard"><div class="shothead"><div><h2>${esc(d.title)}</h2><p class="small soft">${esc(d.time)}. The words go over the shots later, so just film.</p></div><button class="btn" data-act="read" data-id="${d.id}">Open teleprompter</button></div><ol>${d.shots.map((s, i) => { n++; const on = !!get(`t:${d.id}:${i}`); return `<li><button class="tick" data-act="tick" data-id="t:${d.id}:${i}" aria-pressed="${on}"><i aria-hidden="true">${on ? "✓" : n}</i><span><b>${esc(s.what)}</b><span>${esc(s.how)}</span>${s.say ? `<q>${esc(s.say)}</q>` : `<span>No words on this one.</span>`}</span></button></li>`; }).join("")}</ol></section>`).join("")}</div>
  <aside class="card panel" aria-label="About the day">${light(c)}<div><p class="sub">How to hold the phone</p><p>Upright, lens wiped, never sideways. Keep each shot going for 5 seconds after the good part.</p></div><div><p class="sub">Shopping list</p><ul class="buy">${[...new Set(c.dishes.flatMap((x) => x.buy))].map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div>${c.dishes.map((d) => `<div><p class="sub">${esc(d.title)}</p>${hook(d)}</div>`).join("")}${refsOf(c).length ? `<div><p class="sub">Reels to learn from</p><ul class="refs">${refsOf(c).map(refCard).join("")}</ul></div>` : ""}<div><p class="sub">When you're done</p><p>Make one Drive folder for each dish, named after the dish, and put every clip in it.</p></div></aside></div>`;
}

// ---------------------------------------------------------------- what to cook

const kindOf = (r) => ({ cookie: "Cookie", main: "Main", side: "Side or tray", dessert: "Dessert" })[r.kind];
const KINDS = { cookie: "Cookies", main: "Mains", side: "Sides and trays", dessert: "Desserts" };
/** Archive's order to start with, then moved by what Shane loves and passes on. */
function ranked() {
  const feel = (k) => D.recs.filter((r) => r.kind === k).reduce((n, r) => n + ({ love: 5, pass: -4 }[get(`rec:${r.id}`)] || 0), 0);
  return D.recs.map((r) => ({ r, s: r.score + feel(r.kind) + (get(`rec:${r.id}`) === "love" ? 30 : 0) })).sort((a, b) => b.s - a.s).map((x) => x.r);
}
function planRow(r, id) {
  const on = cookOf(r.id);
  const open = cooks().filter((c) => c.date >= today());
  if (on) { const c = cooks().find((x) => x.id === on); return `<div class="plan-row"><a class="btn" href="#cook-${on}">Cooking ${short(c.date)}</a><button class="btn" data-act="off" data-id="${r.id}">Take off</button></div>`; }
  if (!open.length) return `<p class="small soft">No cook days left in this plan. Archive adds the next ones.</p>`;
  return `<div class="plan-row"><select id="${id}" aria-label="Cook day for ${esc(r.title)}">${open.map((c) => `<option value="${c.id}">${short(c.date)}, ${c.dishes.length ? `${c.dishes.length} planned` : "open"}</option>`).join("")}</select><button class="btn main" data-act="on" data-id="${r.id}" data-from="${id}">Add to plan</button></div>`;
}
function ideasView() {
  const all = ranked();
  const free = all.filter((r) => !cookOf(r.id) && get(`rec:${r.id}`) !== "pass");
  const picks = [free.find((r) => r.kind === "cookie"), free.find((r) => r.kind !== "cookie")].filter(Boolean);
  const shown = all.filter((r) => (ui.kind === "all" || r.kind === ui.kind) && get(`rec:${r.id}`) !== "pass");
  const passed = all.filter((r) => get(`rec:${r.id}`) === "pass");
  const top = Math.max(...D.views.map((v) => v.n));
  const [best, second] = [...D.views].sort((a, b) => b.n - a.n);
  return `<header class="head"><div><h1>What to cook</h1><p>Ideas picked for your kitchen: your menu, your numbers and what soul food pages are getting likes for. Tap Love it or Not for me and the order changes.</p></div></header>
  ${picks.length ? `<section class="group"><header><h2>Next up, not planned yet</h2></header><div class="picks">${picks.map((r) => `<article class="pick"><h3>${esc(r.title)}</h3><p>${esc(r.why)}</p><p class="say">Say first: “${esc(r.hook.say)}”</p><button class="btn" data-act="dish" data-id="${r.id}">Script and shots</button>${planRow(r, `p-${r.id}`)}</article>`).join("")}</div></section>` : ""}
  <section class="group"><header><h2>Why these</h2></header><div class="card evidence"><ul class="bars" aria-label="Views for each reel">${D.views.map((v) => `<li><span>${esc(v.title)}</span><span class="bar"><i style="width:${Math.max(2, (v.n / top) * 80)}%"></i><b class="num">${v.n.toLocaleString("en-US")}</b></span></li>`).join("")}</ul>
  <ul class="says"><li><b>Nancy's meatloaf got ${(best.n / second.n).toFixed(1)} times the views of your next best reel.</b> It has a person's name, two flavors everybody knows, and you holding the whole thing up. One reel isn't proof, so the plan tries all three again.</li><li><b>Cookies are the test.</b> You have none on your page yet. The peanut butter ones are already filmed, so they go up first.</li><li class="small soft">Instagram views on ${short(nyDate(new Date(D.asOf)))}. ${D.followers} followers.</li></ul></div></section>
  <section class="group"><header><h2>All the ideas</h2></header><div class="chips" role="group" aria-label="Kind of dish">${[["all", "All"], ...Object.entries(KINDS)].map(([k, n]) => `<button class="btn" data-act="kind" data-id="${k}" aria-pressed="${ui.kind === k}">${n}</button>`).join("")}</div>
  <div class="ideas">${shown.map(idea).join("") || '<p class="card empty">You passed on all of these. Bring one back below.</p>'}</div></section>
  ${passed.length ? `<section class="group"><header><h2>Not for you</h2></header><div class="chips">${passed.map((r) => `<button class="btn" data-act="vote" data-id="${r.id}" data-to="">Bring back ${esc(r.title.toLowerCase())}</button>`).join("")}</div></section>` : ""}`;
}
function idea(r) {
  const vote = get(`rec:${r.id}`);
  return `<article class="card idea"><div><span class="tag">${kindOf(r)}</span></div><h3>${esc(r.title)}</h3><p>${esc(r.why)}</p>${r.by ? `<p class="small" style="color:#ffb27a;font-weight:600">${esc(r.by)}</p>` : ""}
  <dl class="facts" style="margin:0"><dt>Sells</dt><dd>${esc(r.sells)}</dd><dt>Time</dt><dd>${esc(r.time)}</dd></dl>
  <p class="small">“${esc(r.hook.say)}”</p><button class="btn" data-act="dish" data-id="${r.id}">Script and shots</button>
  <div class="foot"><div class="votes"><button class="btn" data-act="vote" data-id="${r.id}" data-to="${vote === "love" ? "" : "love"}" aria-pressed="${vote === "love"}">Love it</button><button class="btn" data-act="vote" data-id="${r.id}" data-to="pass">Not for me</button></div>${planRow(r, `s-${r.id}`)}</div></article>`;
}

// ---------------------------------------------------------------- one recommendation: the original beside his version

const blanks = (t) => esc(t).replace(/\[[^\]]+\]/g, (m) => `<mark>${m}</mark>`);
function openDish(id) {
  const r = rec(id);
  const s = D.scripts[id];
  const c = cooks().find((x) => x.id === cookOf(id));
  const v = c && voices().find((x) => x.items.includes(id));
  const p = D.proposed.find((x) => x.item === id);
  show(`<button class="btn close" data-act="close" aria-label="Close">✕</button><div class="rec" data-rec="${id}">
  <header><h2 id="dialog-title">${esc(r.title)}</h2><p class="soft">${r.ref ? `Based on @${esc(r.ref.creator)}'s reel` : "From your own menu"}. ${r.shots.length} shots, ${length(s.seconds).toLowerCase()}.</p></header>
  <div class="recbody"><aside>${r.ref ? `<h3 class="sub">The original</h3><div class="bigreel"><iframe src="https://www.instagram.com/reel/${esc(r.ref.id)}/embed/" title="Reel by @${esc(r.ref.creator)}" allow="encrypted-media; fullscreen" scrolling="no"></iframe></div><p class="small"><b>@${esc(r.ref.creator)}</b><br><span class="soft">${esc(r.ref.stat)}</span></p><p class="small"><b>What to copy:</b> ${esc(r.ref.take)}</p><a class="linkish" href="https://www.instagram.com/reel/${esc(r.ref.id)}/" target="_blank" rel="noopener noreferrer">Open on Instagram</a>` : ""}
  <div><h3 class="sub">Why this one</h3><p class="small">${esc(r.why)}</p></div><dl class="facts" style="margin:0"><dt>Sells</dt><dd>${esc(r.sells)}</dd><dt>Time</dt><dd>${esc(r.time)}</dd></dl><div><h3 class="sub">Shopping list</h3><ul class="buy">${r.buy.map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div></aside>
  <section><h3 class="sub">Your version</h3><dl class="facts" style="margin:0 0 14px"><dt>Opens on</dt><dd>${esc(r.hook.open)}</dd><dt>On screen</dt><dd>${esc(r.hook.screen)}</dd></dl><button class="btn main" data-act="read" data-id="${id}">Open teleprompter</button>
  <p class="small soft" style="margin-top:12px">Say it your way. Add your amounts as you pour.${r.shots.some((b) => b.say.includes("[")) ? " Fill in the parts in brackets." : ""}</p>
  <ol class="beats">${r.shots.map((b, i) => `<li><p class="small soft num">Shot ${i + 1}, ${b.seconds}s</p><p class="what">${esc(b.what)}</p>${b.say ? `<p class="sayit">“${blanks(b.say)}”</p>` : '<p class="sayit soft">No words. Keep the sound.</p>'}<p class="small soft">${esc(b.how)}</p></li>`).join("")}</ol>
  <div class="cap"><div class="freshhead"><h3 class="sub">Caption</h3><button class="linkish" data-act="copycap" data-id="${id}">Copy</button></div><p class="caption">${esc(r.caption)}</p></div></section></div>
  <footer>${c ? `<p class="small soft">In the Planner. Film ${short(c.date)}${v ? `, voice ${short(v.date)}` : ""}${p ? `, post ${short(p.date)}` : ""}.</p>` : ""}${planRow(r, `r-${id}`)}</footer></div>`);
}

// ---------------------------------------------------------------- teleprompter

let reading = null;
function read(id) {
  if (dialog.open) { const back = $("[data-rec]", dialog)?.dataset.rec; dialog.close(); if (back) return read(id), void (reading.back = back); }
  reading = { id, n: 0, size: +keep.read("flava:size") || 52, from: document.activeElement };
  $("#app").inert = true;
  $("#prompter").hidden = false;
  drawPrompter();
  $("#prompter .stage")?.focus();
}
function drawPrompter() {
  const s = D.scripts[reading.id];
  const el = $("#prompter");
  const end = reading.n >= s.lines.length;
  const say = (i) => (s.lines[i] ? (s.lines[i][1] === "(no line)" ? "Stay quiet on this one." : s.lines[i][1]) : "");
  el.style.setProperty("--size", `${reading.size}px`);
  el.innerHTML = `<header><p>${esc(nameOf(reading.id))} <span class="soft num">${Math.min(reading.n + 1, s.lines.length)} of ${s.lines.length}</span></p><button class="btn" data-act="size" data-to="-6" aria-label="Smaller words">A−</button><button class="btn" data-act="size" data-to="6" aria-label="Bigger words">A+</button><button class="btn" data-act="stop">Close</button></header>
  ${end ? `<div class="stage"><p class="now">That's the whole script.</p><p class="next">${rec(reading.id) && !get(`vo:${reading.id}`) ? "Film the shots first. Record your voice once Archive sends the cut." : "Send the voice memo to Archive."}</p></div><footer><button class="btn" data-act="line" data-to="-99">Read it again</button><button class="btn main" data-act="finish">Mark recorded</button></footer>`
    : `<button class="stage" data-act="line" data-to="1" aria-label="Next line"><span class="see">On screen: ${esc(s.lines[reading.n][0])}</span><span class="now" aria-live="polite">${esc(say(reading.n))}</span><span class="next">${esc(say(reading.n + 1))}</span></button><footer><button class="btn" data-act="line" data-to="-1" ${reading.n ? "" : "disabled style='cursor:default'"}>Back</button><button class="btn main" data-act="line" data-to="1">Next line</button></footer>`}`;
}
function line(by) { reading.n = Math.max(0, Math.min(D.scripts[reading.id].lines.length, reading.n + by)); drawPrompter(); ($("#prompter .stage[data-act]") || $("#prompter [data-act=finish]")).focus(); }
function stop() { const { from, back } = reading || {}; reading = null; $("#prompter").hidden = true; $("#app").inert = false; if (back) openDish(back); else from?.isConnected && from.focus(); }

// ---------------------------------------------------------------- page

const dialog = $("#dialog");
function show(html) { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
dialog.addEventListener("close", () => { dialog.innerHTML = ""; });
dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

const TABS = [["review", "Review"], ["calendar", "Calendar"], ["planner", "Planner"], ["ideas", "What to cook"]];
const route = () => { const h = location.hash.slice(1); return h.startsWith("cook-") ? { tab: "planner", cook: h.slice(5) } : { tab: TABS.some(([t]) => t === h) ? h : "review" }; };
let drawn = "";
function render() {
  const r = route();
  $("#nav").innerHTML = TABS.map(([id, name]) => `<a class="tab" href="#${id}" ${r.tab === id ? 'aria-current="page"' : ""}>${icon(id === "ideas" ? "cook" : id)}<span>${name}</span>${id === "review" && pending() ? `<b aria-label="${pending()} waiting">${pending()}</b>` : ""}</a>`).join("");
  $("#banner").innerHTML = S.store || !S.asked ? "" : `<div class="notice"><span>Your taps are saved on this device only for now. When you're done, copy your picks and text them to Archive.</span><button class="btn" data-act="copy">Copy my picks</button></div>`;
  const view = $("#view");
  const open = [...view.querySelectorAll("details[data-keep][open]")].map((d) => d.dataset.keep);
  const f = document.activeElement;
  const spot = f && view.contains(f) ? (f.id ? `#${CSS.escape(f.id)}` : f.dataset.act ? `[data-act="${f.dataset.act}"][data-id="${CSS.escape(f.dataset.id || "")}"]${f.dataset.to ? `[data-to="${f.dataset.to}"]` : ""}` : null) : null;
  view.innerHTML = r.cook ? shotsView(r.cook) : { review: reviewView, calendar: calendarView, planner: plannerView, ideas: ideasView }[r.tab]();
  for (const id of open) { const d = view.querySelector(`details[data-keep="${id}"]`); if (d) d.open = true; }
  if (spot) view.querySelector(spot)?.focus({ preventScroll: true });
  document.title = `${TABS.find(([t]) => t === r.tab)[1]} | Flava Catering`;
  drawn = location.hash;
}
addEventListener("hashchange", () => { if (!D) return; $(".peek")?.remove(); if (dialog.open) dialog.close(); const moved = drawn !== location.hash; render(); if (moved) { scrollTo(0, 0); $("#main").focus({ preventScroll: true }); } });
let wide = innerWidth;
addEventListener("resize", () => { if (D && innerWidth !== wide) { wide = innerWidth; $(".peek")?.remove(); render(); } });

function picks() {
  const say = (s) => D.review.filter((r) => status(r.id) === s).map((r) => r.title);
  const votes = (v) => D.recs.filter((r) => get(`rec:${r.id}`) === v).map((r) => r.title);
  const lines = [["Approved", say("approved")], ["Don't use", say("x")], ["Changes", D.review.filter((r) => get(`n:${r.id}`)).map((r) => `${r.title}: ${get(`n:${r.id}`)}`)], ["Voice recorded", Object.keys(D.scripts).filter((i) => get(`vo:${i}`)).map((i) => nameOf(i))], ["Love", votes("love")], ["Not for me", votes("pass")], ["Cook days", cooks().map((c) => `${short(c.date)}: ${c.dishes.map((d) => d.title).join(", ") || "open"}`)]];
  return `Flava dashboard, ${short(today())}\n${lines.filter(([, l]) => l.length).map(([t, l]) => `\n${t}\n${l.map((x) => `- ${x}`).join("\n")}`).join("\n")}`;
}
function ics() {
  const z = (iso, m) => `${iso.replaceAll("-", "")}T${String(Math.floor(m / 60)).padStart(2, "0")}${String(m % 60).padStart(2, "0")}00`;
  const t = (s) => s.replace(/([,;\\])/g, "\\$1");
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  const ev = (id, from, to, title, about) => ["BEGIN:VEVENT", `UID:flava-${id}@flavacatering.us`, `DTSTAMP:${stamp}`, `DTSTART;TZID=${NY}:${from}`, `DTEND;TZID=${NY}:${to}`, `SUMMARY:${t(title)}`, `DESCRIPTION:${t(about)}`, "END:VEVENT"];
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Archive Studios//Flava//EN", ...cooks().filter((c) => c.date >= today() && c.dishes.length).flatMap((c) => ev(c.id, z(c.date, c.from), z(c.date, c.to), `Cook and film: ${c.dishes.map((d) => d.title).join(" + ")}`, "Shot list and shopping list are in the dashboard.")), ...voices().filter((v) => v.date >= today()).flatMap((v) => ev(v.id, z(v.date, 1140), z(v.date, 1170), `Record voiceovers: ${v.items.map((i) => nameOf(i)).join(", ")}`, "Scripts are in the dashboard.")), "END:VCALENDAR"].join("\r\n");
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type: "text/calendar" })), download: "flava-cook-days.ics" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("Open the file to add them");
}

/** A dish Archive planned is marked as taken off. One Shane added is just removed. */
async function off(id) {
  if (!D.plan.cooks.some((c) => c.dishes.includes(id))) return put(`add:${id}`, null);
  return (await put(`rm:${id}`, 1)) && (!get(`add:${id}`) || put(`add:${id}`, null));
}

const ACT = {
  dish: (b) => openDish(b.dataset.id),
  copycap: async (b) => { try { await navigator.clipboard.writeText(rec(b.dataset.id).caption); toast("Caption copied"); } catch { toast("Press and hold the caption to copy it"); } },
  watch: (b) => openVideo(b.dataset.id), change: (b) => openChange(b.dataset.id), post: (b) => openPost(b.dataset.id), close: () => dialog.close(),
  decide: async (b) => {
    const { id, to } = b.dataset;
    const again = status(id) === to;
    const saved = put(`d:${id}`, again ? null : { s: to, at: new Date().toISOString() }, again ? "Back to waiting" : to === "approved" ? () => (queued(id) ? `Approved. It posts ${when(queued(id))}` : "Approved") : "Marked not to use");
    const redraw = () => { const box = $("[data-decide]", dialog); if (box) { box.innerHTML = decide(D.review.find((r) => r.id === id)); $("[data-tag]", dialog).innerHTML = statusTag(status(id)); const w = $("[data-when] b", dialog); if (w) w.textContent = goes(D.review.find((r) => r.id === id)); } };
    redraw(); await saved; redraw();
  },
  month: (b) => { const d = new Date(`${ui.month}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + +b.dataset.to); ui.month = d.toISOString().slice(0, 7); render(); $(`[data-act=month][data-to="${b.dataset.to}"]`)?.focus(); },
  day: (b) => { const top = b.getBoundingClientRect().top; ui.day = b.dataset.id; $(".peek")?.remove(); render(); const now = $(`[data-act=day][data-id="${ui.day}"]`); if (now) scrollBy(0, now.getBoundingClientRect().top - top); },
  tick: (b) => put(b.dataset.id, get(b.dataset.id) ? null : 1),
  voiced: (b) => put(`vo:${b.dataset.id}`, get(`vo:${b.dataset.id}`) ? null : 1, get(`vo:${b.dataset.id}`) ? "Back on the list" : "Marked recorded"),
  read: (b) => read(b.dataset.id), line: (b) => line(+b.dataset.to), stop, size: (b) => { reading.size = Math.max(28, Math.min(88, reading.size + +b.dataset.to)); keep.write("flava:size", reading.size); drawPrompter(); $(`#prompter [data-act=size][data-to="${b.dataset.to}"]`)?.focus(); },
  finish: () => { const { id } = reading; stop(); void put(`vo:${id}`, 1, "Marked recorded"); },
  kind: (b) => { ui.kind = b.dataset.id; render(); },
  vote: async (b) => { const { id, to } = b.dataset; const planned = to === "pass" && cookOf(id); if (await put(`rec:${id}`, to || null, { love: "Moved up", pass: planned ? "Taken off the plan too" : "Moved to Not for you" }[to]) && planned) await off(id); },
  on: async (b) => { const { id, from } = b.dataset; const to = $(`#${CSS.escape(from)}`).value; const c = cooks().find((x) => x.id === to); if (get(`rm:${id}`) && !(await put(`rm:${id}`, null))) return; await put(`add:${id}`, to, `Added to ${short(c.date)}`); if ($(`[data-rec="${id}"]`, dialog)) openDish(id); },
  off: async (b) => { const { id } = b.dataset; if (await off(id)) toast("Taken off the plan"); if ($(`[data-rec="${id}"]`, dialog)) openDish(id); },
  ics, copy: async () => { try { await navigator.clipboard.writeText(picks()); toast("Copied. Paste it in a text to Archive"); } catch { show(`<div class="simple"><h2 id="dialog-title">Your picks</h2><p class="caption">${esc(picks())}</p><button class="btn" data-act="close">Close</button></div>`); } },
};
document.addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (!b || b.disabled) return; if (b.tagName !== "A") e.preventDefault(); void ACT[b.dataset.act]?.(b); });
document.addEventListener("change", (e) => { const m = e.target.dataset?.move; if (m) { ui.day = e.target.value; const base = [...D.plan.cooks, ...D.plan.voices].find((x) => x.id === m).date; void put(`mv:${m}`, e.target.value === base ? null : e.target.value, `Moved to ${short(e.target.value)}`); } });
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.target.id === "gateform") return void start($("#gatekey").value.trim().replace(/^.*#k=/, ""));
  if (e.target.dataset.form === "change") { const { id } = e.target.dataset; const text = $("#note").value.trim(); 
    // A finished reel with a change asked for shouldn't go up as it is.
    const hold = text && text !== get(`n:${id}`) && status(id) === "approved" && D.review.find((r) => r.id === id).post;
    if (!(await put(`n:${id}`, text || null, text ? (hold ? null : "Note saved") : "Note removed"))) return;
    dialog.close();
    if (hold) await put(`d:${id}`, null, "Note saved. It won't post until you approve it again");
  }
});
document.addEventListener("keydown", (e) => {
  if (!reading) { if (e.key === "Escape") $(".peek")?.remove(); return; }
  if (e.key === "Escape") { e.preventDefault(); setTimeout(stop); } // after the key, or it closes the recommendation behind it too
  else if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown") { e.preventDefault(); line(1); } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); line(-1); }
});
document.addEventListener("pointerover", (e) => { const c = e.pointerType === "mouse" && e.target.closest?.(".block.film") && e.target.closest("[data-peek]"); if (c && c.dataset.peek && !$(".peek")) peek(c); });
document.addEventListener("pointerout", (e) => { if (e.target.closest?.("[data-peek]") && !e.relatedTarget?.closest?.("[data-peek], .peek")) unpeek(); });

function gate(why) { $("#gate").hidden = false; $("#app").hidden = true; if (why) $("#gatewhy").textContent = why; }
async function start(key) {
  if (!key) return gate();
  try { D = await unlock(key); } catch (e) { return gate(e.message === "wrong" ? "That link doesn't open this dashboard. Ask Archive for the current one." : "The dashboard couldn't load. Check your connection and try again."); }
  keep.write(KEYNAME, key);
  // The key leaves the address bar, so it isn't in a screenshot or a shared tab.
  history.replaceState(null, "", location.pathname + (/^#k=/.test(location.hash) || !location.hash ? "#review" : location.hash));
  S.state = localState();
  $("#gate").hidden = true;
  $("#app").hidden = false;
  render();
  if (await sync()) render();
  setInterval(async () => { if (document.hidden || dialog.open || reading || /^(SELECT|TEXTAREA|INPUT)$/.test(document.activeElement?.tagName)) return; if (await sync()) render(); }, 60_000);
}
void start(/^#k=/.test(location.hash) ? location.hash.slice(3) : keep.read(KEYNAME));
