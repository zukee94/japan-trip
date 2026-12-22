# Japan trip planner (shared versions)

Live: https://zukee94.github.io/japan-trip/

- Opens the newest saved version. `?v=<id>` opens a specific one.
- Edits stay as a draft in your browser until you press **שמירת גרסה** (save as new version).
- Every saved version is kept; nobody can overwrite or delete another version.

## How it works
- `index.html` – the planner (single file, Hebrew RTL).
- `versions.js` / `versions.css` – the shared-versions layer.
- `config.js` – Supabase project URL + publishable key (public by design).
- Database: Supabase project `japan-trip`, table `public.versions`
  (`id, created_at, title, author, note, parent_id, data jsonb`).
  Row Level Security lets anyone read and insert; update/delete are not granted.
  To remove a version, delete the row in the Supabase dashboard (Table editor).
- `seed/` – the two original files' data (תכנון ראשוני, גיגירסה 1).

## Google Maps short links

Browsers can't follow Google's short share links (maps.app.goo.gl) to read the
location, so the site asks a small Supabase Edge Function, `maps-link`, to do it.
Its code is in `supabase/functions/maps-link/index.ts`; it was deployed from the
Supabase dashboard (Edge Functions) with "Verify JWT" off. It only accepts
Google Maps short links and only follows them to Google Maps addresses.
To change it, paste the new code into the function's Code tab and deploy.

## Updating
Browsers cache files for ~10 minutes. When you change `config.js`, `versions.*` or `metro.*`,
bump the `?v=N` number on their links in `index.html` so visitors get the new files immediately.
