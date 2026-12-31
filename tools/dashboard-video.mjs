// Adds or replaces a review video on Shane's dashboard. The id is the one in the plan's "review" list.
//
//   node tools/dashboard-video.mjs key                                 makes a new upload key; put its fingerprint in api/flava.mjs and deploy
//   FLAVA_UPLOAD_KEY=... node tools/dashboard-video.mjs <id> <file.mp4>  uploads (H.264 MP4, up to 200 MB)
//
// The key is never committed. If it's lost, make a new one: the old one stops working when the new fingerprint is deployed.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";

const [, , id, file] = process.argv;
if (id === "key") {
  const key = randomBytes(32).toString("hex");
  console.log(`Key:         ${key}\nFingerprint: ${createHash("sha256").update(key).digest("hex")}`);
  process.exit(0);
}
const key = process.env.FLAVA_UPLOAD_KEY;
const site = process.env.FLAVA_SITE || "https://www.flavacatering.us";
if (!key || !id || !file) { console.error("Set FLAVA_UPLOAD_KEY, then: node tools/dashboard-video.mjs <id> <file.mp4>"); process.exit(1); }
const r = await fetch(`${site}/api/flava`, { method: "PUT", headers: { "x-flava-upload": key, "Content-Type": "application/json" }, body: JSON.stringify({ video: id }) });
const { url, error } = await r.json();
if (!url) { console.error(error); process.exit(1); }
const up = await fetch(url, { method: "PUT", body: fs.readFileSync(file) });
if (!up.ok) { console.error(up.status, await up.text()); process.exit(1); }
console.log("Uploaded", id);
