# Shane's dashboard

`/dashboard` is the client dashboard: review videos, posting calendar, cook and voice planner, and what to cook next.

- **It opens only with the private link** (`/dashboard/#k=...`). This repo is public, so the plan, captions and numbers are committed sealed in `dashboard/data.enc`. Never commit the link, the key or `plan.json`.
- **Change the plan:** `FLAVA_KEY=... node tools/dashboard-data.mjs open > plan.json`, edit it, then `FLAVA_KEY=... node tools/dashboard-data.mjs seal plan.json`.
- **Save decisions for everyone:** connect an Upstash Redis store to the Vercel project. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Until then, taps stay on the device they were made on.
- **Keep the calendar live:** add `POSTIZ_API_KEY` in Vercel. Only Flava's channel is ever sent to the page.
- The API is `api/flava.mjs`. It has no packages.
