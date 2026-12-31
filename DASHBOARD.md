# Shane's dashboard

`/dashboard` is the client dashboard: review videos, posting calendar, cook and voice planner, and what to cook next.

- **It opens only with the private link** (`/dashboard/#k=...`). This repo is public, so the plan, captions and numbers are committed sealed in `dashboard/data.enc`. Never commit the link, a key or `plan.json`.
- **Change the plan:** `FLAVA_KEY=... node tools/dashboard-data.mjs open > plan.json`, edit it, then `FLAVA_KEY=... node tools/dashboard-data.mjs seal plan.json`.
- **Decisions are shared.** They are saved in the project's private Vercel Blob store (`dashboard/state.json`), so everyone with the link sees the same thing.
- **Add a review video:** add it to `review` in the plan, then upload it with `tools/dashboard-video.mjs`. Videos are in the same private store under `cuts/`.
- **Approving a finished reel puts it in the Postiz queue** for its `post` day, or the next open Wednesday 6:15 PM or Saturday 12:15 PM. It needs `media` (already uploaded to Postiz) and `caption` in the plan. Taking the approval back takes it out of the queue. If Postiz is down, the dashboard tries again on the next visit.
- **`POSTIZ_API_KEY`** in Vercel turns on the live calendar and the queue. Only Flava's channel is ever read or posted to.
- The API is `api/flava.mjs`.
