# Deployment & GitHub OAuth Setup Plan — Staffinity AI

**Repo:** `StaffinityAI/astro-ssg-decap-demo`  
**Org:** `StaffinityAI` (GitHub)  
**Goal:** Decap CMS admin (`/admin/`) accessible to authenticated org members only, backed by GitHub OAuth via Cloudflare Pages Functions.

---

## Phase 0: Prerequisites & Repo Access

- [x] **Get Jan to grant you Admin access** to the `StaffinityAI` GitHub org (or at least access to create/manage OAuth Apps under the org and link the repo to Cloudflare Pages).
- [x] **Verify Cloudflare login** — run `cf whoami` to confirm you're logged in to the correct Cloudflare account (the one that owns the Pages project).
- [x] **Verify repo is connected to Cloudflare Pages** — log into the Cloudflare Dashboard → Workers & Pages → confirm `astro-ssg-decap-demo` (or whatever the project name is) exists. If not, you'll create it in Phase 1.
- [x] **Install the Cloudflare Pages GitHub App** on the `StaffinityAI` org (Settings → GitHub → Cloudflare Pages) so Cloudflare can clone the private repo.

---

## Phase 1: Deploy a Blank Site to Cloudflare Pages (Get a URL)

> **Why first?** The GitHub OAuth app requires a callback URL that points to a live, deployed site. You need the URL before you can register the OAuth app.

### Step-by-step:

1. **Push the current code** to the `main` branch of `StaffinityAI/astro-ssg-decap-demo`.
2. **Go to Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. **Authorize Cloudflare Pages** on the `StaffinityAI` GitHub org (if not done already).
4. **Select the repo** `StaffinityAI/astro-ssg-decap-demo`.
5. **Configure build settings**:
   | Setting | Value |
   |---|---|
   | Build command | `bun run build` |
   | Build output directory | `dist` |
   | Root directory | *(leave blank — project is at repo root)* |
   | Environment variables | *(none yet — added in Phase 5)* |
6. **Click "Save and Deploy"** — Cloudflare clones the repo, installs dependencies with Bun, builds Astro, and deploys to `<project>.pages.dev`.
7. **Note the URL** — e.g. `https://astro-ssg-decap-demo.pages.dev`. You'll need this for:
   - GitHub OAuth app's Authorization callback URL
   - `base_url` in `config.yml`
   - `BASE_URL` environment variable

---

## Phase 2: Register a GitHub OAuth App (Organization-Owned)

> **Critical:** Register the OAuth app under the **StaffinityAI** organization, *not* your personal GitHub account. Only an org-owned OAuth app can enforce org-level access restrictions.

### Step-by-step:

1. **Navigate to org OAuth apps:**  
   `https://github.com/organizations/StaffinityAI/settings/applications/new`
2. **Fill in the form:**
   | Field | Value |
   |---|---|
   | Application name | `Staffinity AI CMS (Staging)` *(or similar)* |
   | Homepage URL | `https://astro-ssg-decap-demo.pages.dev` *(or whatever CF assigned)* |
   | Description | `Decap CMS authentication for content management` |
   | Authorization callback URL | `https://astro-ssg-decap-demo.pages.dev/api/callback` |
3. **Click "Register application"**.
4. **Copy the Client ID** — visible on the app settings page.
5. **Generate and copy a Client Secret** — shown only once; store it securely.
6. **(Optional) Restrict the OAuth app to org members only:**
   - Go to `GitHub → StaffinityAI → Settings → Third-party access → OAuth app policy`
   - Set policy to **"Restrict access"** so only approved org members can authorize the app
   - Explicitly grant the new OAuth app access to the private repos it needs
   - This ensures only StaffinityAI org members can log into the Decap CMS admin

> ⚠️ GitHub only allows **one** callback URL per OAuth app. If you need staging + production, create separate OAuth apps (see Phase 7).

---

## Phase 3: Rewrite Cloudflare Functions for Repo-Scoped Access

Both `functions/api/auth.js` and `functions/api/callback.js` already exist but need to be **rewritten** per the updated docs (`docs/github-login-oauth-cf.md`). Key changes:

| Change | Reason |
|---|---|
| Repo collaborator verification | After token exchange, verify user is a collaborator on the specific repo via GitHub API |
| CSRF + repo in state | `state` param encodes both CSRF token **and** target repo (base64 JSON) |
| Cookie-based token passing | Store `decap_cms_token` cookie and redirect to `/admin/` instead of `postMessage` |
| `GITHUB_REPO` env var | Required — scopes access to a specific repo (e.g. `StaffinityAI/astro-ssg-decap-demo`) |
| `env.BASE_URL` for redirect URIs | Use `env.BASE_URL \|\| url.hostname` for consistency across environments |

### `functions/api/auth.js` — rewrite:

```js
const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";

export function onRequest(context) {
  const { env } = context;
  const clientId = env.GITHUB_CLIENT_ID;

  if (!clientId) {
    return new Response("GITHUB_CLIENT_ID not configured", { status: 500 });
  }

  const redirectUri = `${env.BASE_URL || "https://<project>.pages.dev"}/api/callback`;
  const state = JSON.stringify({
    csrf: crypto.randomUUID(),
    repo: env.GITHUB_REPO,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "repo",
    state: btoa(state),
  });

  const url = `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      "Set-Cookie": `oauth_state=${btoa(state)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=300`,
    },
  });
}
```

### `functions/api/callback.js` — rewrite:

```js
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_URL = "https://api.github.com";

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = extractCookie(request.headers.get("Cookie"), "oauth_state");

  // Validate state (CSRF protection)
  if (!state || state !== cookieState) {
    return new Response("Invalid state parameter — possible CSRF attack", { status: 403 });
  }

  if (!code) {
    return new Response("Missing authorization code", { status: 400 });
  }

  // Decode state to extract target repo
  let targetRepo;
  try {
    const stateData = JSON.parse(atob(state));
    targetRepo = stateData.repo;
  } catch {
    return new Response("Invalid state format", { status: 400 });
  }

  if (!targetRepo) {
    return new Response("GITHUB_REPO not configured in OAuth state", { status: 500 });
  }

  const clientId = env.GITHUB_CLIENT_ID;
  const clientSecret = env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return new Response("OAuth credentials not configured", { status: 500 });
  }

  // Exchange code for access token
  const tokenResponse = await fetch(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
  });

  const tokenData = await tokenResponse.json();
  if (tokenData.error) {
    return new Response(`OAuth error: ${tokenData.error_description || tokenData.error}`, { status: 400 });
  }

  const accessToken = tokenData.access_token;

  // Verify the user is a collaborator on the target repo
  const canAccess = await checkRepoAccess(accessToken, targetRepo);
  if (!canAccess) {
    return new Response(
      "Access denied: You are not a collaborator on this repository. " +
      "Only invited members of the repo can access the CMS.",
      { status: 403 },
    );
  }

  const siteUrl = env.BASE_URL || `https://${url.hostname}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${siteUrl}/admin/`,
      "Set-Cookie": `decap_cms_token=${accessToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`,
    },
  });
}

async function checkRepoAccess(token, repo) {
  const userRes = await fetch(`${GITHUB_API_URL}/user`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return false;
  const user = await userRes.json();

  const collabRes = await fetch(
    `${GITHUB_API_URL}/repos/${repo}/collaborators/${user.login}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (collabRes.status === 204) return true;

  const repoRes = await fetch(`${GITHUB_API_URL}/repos/${repo}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!repoRes.ok) return false;
  const repoData = await repoRes.json();
  return repoData.permissions?.push === true;
}

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}
```

### OAuth Flow (updated):

| Step | What happens |
|---|---|
| 1 | User visits `/admin/`, clicks "Login with GitHub" |
| 2 | Decap CMS redirects to `/api/auth` |
| 3 | `auth.js` generates state (CSRF + repo), sets `oauth_state` cookie, redirects to GitHub |
| 4 | User authorizes org-owned OAuth app on GitHub |
| 5 | GitHub redirects to `/api/callback?code=xxx&state=...` |
| 6 | `callback.js` validates CSRF state cookie |
| 7 | Exchanges `code` for access token |
| 8 | **Verifies user is a collaborator on `GITHUB_REPO`** via GitHub API |
| 9 | If not a collaborator → returns 403 |
| 10 | If authorized → sets `decap_cms_token` cookie, redirects to `/admin/` |

---

## Phase 4: Configure `config.yml` & Admin HTML

### `public/admin/config.yml`

Replace placeholder values with actual values per the new docs:

```yaml
backend:
  name: github
  repo: StaffinityAI/astro-ssg-decap-demo
  branch: main
  base_url: https://astro-ssg-decap-demo.pages.dev
  auth_endpoint: api/auth

site_url: https://astro-ssg-decap-demo.pages.dev
display_url: https://astro-ssg-decap-demo.pages.dev

media_folder: "public/images/uploads"
public_folder: "/images/uploads"

collections:
  - name: "blog"
    label: "Blog"
    folder: "src/content/blog"
    create: true
    slug: "{{slug}}"
    fields:
      - { label: "Title", name: "title", widget: "string" }
      - { label: "Publish Date", name: "date", widget: "datetime" }
      - { label: "Body", name: "body", widget: "markdown" }
```

Changes from current config:
| Field | Current | Updated |
|---|---|---|
| `site_domain` | Present | **Removed** (not needed) |
| `auth_endpoint` | `/api/auth` | `api/auth` (no leading slash) |
| `site_url` / `display_url` | Missing | Added for consistency |

Keep the local proxy block commented out for local dev.

### `public/admin/index.html`

Already set up correctly. Verify version is pinned:

```html
<script src="https://unpkg.com/decap-cms@^3.4.0/dist/decap-cms.js"></script>
```

### Decap CMS OAuth flow (updated):

1. User visits `/admin/` → Decap CMS loads `config.yml`
2. Decap CMS sees `backend.name: github` with `base_url` + `auth_endpoint`
3. User clicks "Login with GitHub" → Decap CMS redirects to `<base_url>/<auth_endpoint>` → `/api/auth`
4. `/api/auth` redirects to GitHub OAuth with `scope=repo` + repo info encoded in `state`
5. User authorizes the org-owned OAuth app
6. GitHub redirects to `/api/callback` with `?code=...&state=...`
7. Cloudflare Function validates CSRF state, exchanges `code` for token
8. **Function checks GitHub API to verify user is a repo collaborator**
9. If authorized → sets `decap_cms_token` cookie, redirects to `/admin/`
10. Decap CMS reads token from cookie and uses it for GitHub API calls

---

## Phase 5: Add Environment Variables to Cloudflare Pages

### Add to Production environment:

1. Go to **Cloudflare Dashboard → Pages → `astro-ssg-decap-demo` → Settings → Environment variables**
2. Add these **Production** variables:

| Variable | Value | Notes |
|---|---|---|
| `GITHUB_CLIENT_ID` | `Iv23...` (from Phase 2) | Always visible in GitHub OAuth app settings |
| `GITHUB_CLIENT_SECRET` | `a1b2...` (from Phase 2) | Treat like a password — encrypt at rest by CF |
| `GITHUB_REPO` | `StaffinityAI/astro-ssg-decap-demo` | **Required.** Repo to scope access to. Only collaborators can log in. |
| `BASE_URL` | `https://astro-ssg-decap-demo.pages.dev` | No trailing slash |

3. **(Optional) Preview environment:** If you use CF preview deployments for PR branches, add the same vars to **Preview**. Be aware that GitHub OAuth only allows one callback URL per app — preview URLs won't work unless you use a wildcard callback or separate OAuth apps.

---

## Phase 6: Re-deploy & Verify

### 6.1 Trigger a deployment

After updating functions, config.yml, and env vars:

```bash
git add -A && git commit -m "Configure GitHub OAuth for Decap CMS" && git push
```

Or manually trigger from Cloudflare Dashboard → Pages → Deployments → Deploy latest commit.

### 6.2 Verify in Cloudflare Dashboard

- Go to **Pages → `astro-ssg-decap-demo` → Functions** tab
- Confirm both `api/auth` and `api/callback` are listed as deployed functions
- Check the function logs for any errors

### 6.3 Test the full OAuth flow

1. Visit `https://astro-ssg-decap-demo.pages.dev/admin/`
2. ✅ Decap CMS admin UI loads
3. Click **"Login with GitHub"**
4. ✅ You're redirected to `https://github.com/login/oauth/authorize?client_id=...`
5. Authorize the OAuth app
6. ✅ You're redirected back to `/admin/` and Decap CMS shows you're logged in
7. ✅ Blog collection and posts are visible

### 6.4 Verify org-only access

- Have a non-org GitHub user try to login — they should get a **403** or authorization denied
- Check `GitHub → StaffinityAI → Settings → Third-party access` — only approved org members should appear

### 6.5 Troubleshooting checklist

| Symptom | Likely cause | Fix |
|---|---|---|
| `/api/auth` returns 404 | Functions not deployed or at wrong path | Check `functions/` is at repo root, re-deploy |
| GitHub says "redirect_uri mismatch" | Callback URL in OAuth app != what `/api/auth` sends | Match exactly, no trailing slash |
| "Not authorized" after login | Token has insufficient scope | Ensure `scope: repo` in `auth.js` |
| Decap CMS shows "Not logged in" after redirect | Token not reaching Decap CMS | Check `decap_cms_token` cookie domain/Secure flag, verify cookie is set on same domain |
| Repo collaborator gets 403 | `GITHUB_REPO` env var mismatch or API issue | Check `GITHUB_REPO` value matches exactly (case-sensitive), check CF Function logs |
| OAuth app denied for non-org users | Org OAuth app policy set to "Restrict access" | ✅ This is the desired behavior |

---

## Phase 7: Production Deployment (Custom Domain + Separate OAuth App)

### Why:

- The `.pages.dev` URL is fine for staging but not for production
- GitHub only allows one callback URL per OAuth app
- You want separate OAuth apps for staging vs production to avoid accidentally breaking production while testing

### Steps:

1. **Add a custom domain** in Cloudflare Pages (e.g. `cms.staffinity.ai` or `admin.staffinity.ai`)
   - Cloudflare Dashboard → Pages → `astro-ssg-decap-demo` → Custom domains → Set up
   - Can use a Cloudflare-managed domain or a third-party domain proxied through Cloudflare
2. **Register a second GitHub OAuth app** under `StaffinityAI` org for production:
   - Application name: `Staffinity AI CMS (Production)`
   - Homepage URL: `https://cms.staffinity.ai`
   - Authorization callback URL: `https://cms.staffinity.ai/api/callback`
3. **Add production environment variables** (Cloudflare supports per-environment vars):
   - `GITHUB_CLIENT_ID` → production OAuth app's Client ID
   - `GITHUB_CLIENT_SECRET` → production OAuth app's Client Secret
   - `BASE_URL` → `https://cms.staffinity.ai`
4. **Update `config.yml`** via environment-specific config or branch
5. **Set up a Cloudflare branch alias** so `main` branch → production custom domain, other branches → preview domains
6. **Test** the full flow on the custom domain

---

## Summary of Files to Modify

| File | Action |
|---|---|
| `functions/api/auth.js` | **Rewrite:** encode repo in state, set `oauth_state` cookie, use `env.BASE_URL`, 302 redirect with `scope=repo` |
| `functions/api/callback.js` | **Rewrite:** validate CSRF state, decode repo from state, exchange code, call `checkRepoAccess()`, set `decap_cms_token` cookie, redirect to `/admin/` |
| `public/admin/config.yml` | Replace placeholders, remove `site_domain`, change `auth_endpoint` to no leading slash, add `site_url`/`display_url` |
| `public/admin/index.html` | No changes needed (verify CDN version is pinned) |
| `astro.config.mjs` | No changes needed (already outputs to `dist/`) |
| *(New)* Cloudflare env vars | Add `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REPO`, `BASE_URL` |

---

## Access Restriction Summary

To restrict admin access to repo collaborators only:

1. **Org-owned OAuth app** — registered under `StaffinityAI`, not a personal account ✅
2. **`scope: repo`** in `auth.js` — required for private repos
3. **`GITHUB_REPO` env var** — encodes the target repo into the OAuth state
4. **`checkRepoAccess()` in `callback.js`** — calls GitHub API (`GET /repos/:owner/:repo/collaborators/:username`) after token exchange to verify the user is a collaborator. Rejects non-collaborators with 403.
5. **Organization OAuth app policy** (optional) — set `Third-party access → Policy: Restrict access` for an additional org-level guard
