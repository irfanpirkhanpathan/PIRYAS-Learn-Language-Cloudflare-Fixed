# PIRYAS Learn Language — Cloudflare Workers deployment

## What was repaired
- Repaired the missing Spanish course object header in `src/data/languages.ts`.
- Removed the reference to the undefined `LANGUAGES_PART_2` array. The eight existing course records are exported from `LANGUAGES_PART_1`.
- Added the Vite `dist` static-assets binding to `wrangler.toml`, routing `/api/*` requests through the Worker.
- Replaced Vite's ESM-incompatible `__dirname` lookup with `fileURLToPath(import.meta.url)`.

## 1. Build the website
Run in the project root:

```powershell
bun install --frozen-lockfile
bun run build
```

The build should create the `dist` folder.

## 2. Create the Cloudflare resources (one time)
Login first:

```powershell
bunx wrangler login
```

Create the D1 database:

```powershell
bunx wrangler d1 create piryas-ecosystem-db
```

Copy the `database_id` returned by Cloudflare and replace
`REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID` in `wrangler.toml`.

Create the R2 bucket:

```powershell
bunx wrangler r2 bucket create piryas-media-assets
```

Apply the database schema:

```powershell
bunx wrangler d1 execute piryas-ecosystem-db --remote --file=cloudflare/d1-schema.sql
```

## 3. Add server-side secrets
Run each command and enter the value when Wrangler prompts. Never put these values in frontend code or commit them to Git:

```powershell
bunx wrangler secret put ADMIN_TOKEN_SECRET
bunx wrangler secret put USER_JWT_SECRET
bunx wrangler secret put PAYMENT_SIGNING_SECRET
bunx wrangler secret put CLERK_SECRET_KEY
bunx wrangler secret put RAZORPAY_KEY_ID
bunx wrangler secret put RAZORPAY_KEY_SECRET
bunx wrangler secret put RAZORPAY_WEBHOOK_SECRET
```

Only configure payment/Clerk secrets if those features are enabled and you have the corresponding provider credentials.

## 4. Deploy
From the project root:

```powershell
bun run build
bunx wrangler deploy
```

After deployment, open the Worker URL. Static website routes are served from `dist`; `/api/*` routes are handled by `cloudflare/worker.ts`.

## Important
The D1 database ID is account-specific and cannot be filled in by the project ZIP. Deployment will fail until you create the D1 database and replace the placeholder in `wrangler.toml`. The full Vite production build must also be run in your environment after dependencies install; this repair was syntax-checked, but dependency installation timed out in the repair environment.
