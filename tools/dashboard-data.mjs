// Seals and opens the private half of Shane's dashboard: dashboard/data.enc.
//
//   FLAVA_KEY=<the part of the private link after #k=> node tools/dashboard-data.mjs open  > plan.json
//   FLAVA_KEY=<same>                                   node tools/dashboard-data.mjs seal  plan.json
//
// This repo is public, so the plan, captions and numbers are only ever committed sealed (AES-256-GCM).
// Never commit plan.json or the key.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";

const [, , action, file] = process.argv;
const key = process.env.FLAVA_KEY;
const FILE = new URL("../dashboard/data.enc", import.meta.url);
if (!key || key.length < 22 || !["open", "seal", "fingerprint"].includes(action)) { console.error("Set FLAVA_KEY, then use: open | seal <file> | fingerprint"); process.exit(1); }
const sha = (s) => createHash("sha256").update(s).digest();
const dataKey = sha(`flava-data:${key}`);
if (action === "fingerprint") console.log(sha(sha(`flava-api:${key}`).toString("hex")).toString("hex"));
if (action === "seal") {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", dataKey, iv);
  const sealed = Buffer.concat([c.update(JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")))), c.final()]);
  fs.writeFileSync(FILE, Buffer.concat([iv, sealed, c.getAuthTag()]));
  console.error("Sealed", FILE.pathname);
}
if (action === "open") {
  const b = fs.readFileSync(FILE);
  const d = createDecipheriv("aes-256-gcm", dataKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  process.stdout.write(JSON.stringify(JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()])), null, 1));
}
