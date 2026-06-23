---
tags:
  - decapcms
  - cloudflare
  - cloudflare-pages
  - cloudflare-functions
  - oauth
  - github
  - github-oauth
  - private-repo
  - organization
  - serverless
  - jamstack
  - cms
  - static-site
  - guide
  - astro
---
# GitHub OAuth for Cloudflare Pages + DecapCMS: Private Organization Repo

**Scope:** Private GitHub repository (single-repo scope) + Cloudflare Pages + Cloudflare Functions + DecapCMS

## Overview

This guide details the end-to-end setup of GitHub OAuth authentication for DecapCMS when deployed on Cloudflare Pages, specifically for a **single private repository**. Access is scoped to **collaborators of that specific repo only** — not the entire organization. This is more involved than a public personal repo because:

- The OAuth app must be registered under the organization, not a personal account
- The OAuth flow needs the `repo` scope to access private repository contents
- Organization members must authorize the app (org-level OAuth app policies apply)
- Cloudflare Pages connects to the organization's repository
- **After token exchange, the Cloudflare Function verifies the user is a collaborator on the specific repo — rejecting access otherwise**

## Prerequisites

- Admin access to the GitHub organization
- A Cloudflare account with Pages enabled
- An Astro (or any static site generator) project ready to deploy
- The project repo is hosted under the GitHub organization

---

## Step 1: Deploy the Static Site to Cloudflare Pages (Before OAuth)

> **Why first?** You need the Cloudflare Pages URL (`https://<project>.pages.dev` or a custom domain) to configure the OAuth app's callback URLs. The OAuth redirect must point to a real, deployed URL.

### 1.1 Connect the Organization Repo

1. Go to **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**
2. Select the **GitHub organization** from the dropdown (not your personal account)
3. Search and select the private repo
4. If the repo doesn't appear, Cloudflare needs access — go to **GitHub → Organization Settings → Third-party access** and grant Cloudflare Pages access, or install the Cloudflare Pages GitHub App on the org

### 1.2 Configure Build Settings

| Setting | Value |
|---|---|
| **Build framework** | Astro (or pick your SSG) |
| **Build command** | `npm run build` or `bun run build` |
| **Build output directory** | `dist` |
| **Root directory** | (leave blank if at repo root, or set to `decapcms/` if nested) |
| **Environment variables** | None yet (add OAuth env vars after deploying) |

### 1.3 First Deploy

Click **Save and Deploy**. Cloudflare will:
- Clone the private repo
- Run the build command
- Deploy the output to `<project>.pages.dev`

Note the URL — you'll need it in Step 2.

---

## Step 2: Register a GitHub OAuth App (Organization-Owned)

> **Critical:** The OAuth app MUST be registered under the **organization**, not under a personal GitHub account. An organization-owned OAuth app can request access to org repos on behalf of org members.

### 2.1 Navigate to Org OAuth Apps

```
GitHub → Your organization → Settings → Developer settings → OAuth Apps → Register a new application
```

Or directly: `https://github.com/organizations/<ORG_NAME>/settings/applications/new`

### 2.2 Fill in OAuth App Details

| Field | Value |
|---|---|
| **Application name** | `Staffinity AI CMS (Staging)` or similar descriptive name |
| **Homepage URL** | `https://<project>.pages.dev` (your Cloudflare URL) |
| **Application description** | DecapCMS authentication for content management |
| **Authorization callback URL** | `https://<project>.pages.dev/api/callback` |

> ⚠️ The callback URL must match exactly what the Cloudflare Function expects. No trailing slash.

### 2.3 Register and Save Credentials

After registering:
- **Client ID** — Copy this immediately (it is always visible)
- **Generate a new Client Secret** — Copy this immediately (shown once)

Store these securely — they'll be added to Cloudflare as environment variables.

---

## Step 3: Create Cloudflare Pages Functions (OAuth Handlers)

Cloudflare Pages Functions are serverless functions deployed alongside your static site. They live at the **project root** in a `functions/` directory.

> **Core constraint:** Access must be restricted to **collaborators of the specific GitHub repository only**, not the entire organization. The OAuth flow below enforces this by verifying repo membership after token exchange.

### 3.1 Project Structure

```
<project-root>/
├── functions/
│   └── api/
│       ├── auth.js        # GET /api/auth — initiates OAuth flow
│       └── callback.js    # GET /api/callback — handles OAuth callback
├── public/                # or src/ for Astro
├── dist/                  # build output
└── ...
```

Cloudflare automatically deploys any `.js`/`.ts` file under `functions/` as serverless endpoints. A file at `functions/api/auth.js` becomes `https://<site>/api/auth`.
### 3.2 `functions/api/auth.js`

This function redirects the user to GitHub's OAuth authorization page. It encodes the target repository into the state parameter so the callback can verify repo membership.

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
    repo: env.GITHUB_REPO,       // e.g., "ORG_NAME/REPO_NAME"
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "repo",            // Required for private repos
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

**Key points for private single-repo scope:**
- `scope: "repo"` grants access to private repositories. Without this, GitHub returns a token with only `public_repo` scope.
- The `state` parameter encodes both a CSRF token **and the target repo** (`GITHUB_REPO` env var). The callback decodes this to know which repo to check membership against.
- `btoa` base64-encodes the JSON state so it survives URL transport safely.

### 3.3 `functions/api/callback.js`

This function handles the OAuth callback, exchanges the authorization `code` for an access token, **verifies the user is a collaborator on the target repository**, and stores the token in a session cookie. If the user is not a repo collaborator, access is denied with a 403.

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
    return new Response("Invalid state parameter — possible CSRF attack", {
      status: 403,
    });
  }

  if (!code) {
    return new Response("Missing authorization code", { status: 400 });
  }

  // Decode the state to extract the target repo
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
  const redirectUri = `${env.BASE_URL || "https://<project>.pages.dev"}/api/callback`;

  // Exchange code for access token
  const tokenResponse = await fetch(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code: code,
      redirect_uri: redirectUri,
    }),
  });

  const tokenData = await tokenResponse.json();

  if (tokenData.error) {
    return new Response(`OAuth error: ${tokenData.error_description || tokenData.error}`, {
      status: 400,
    });
  }

  const accessToken = tokenData.access_token;

  // Verify the authenticated user is a collaborator on the target repo
  const canAccess = await checkRepoAccess(accessToken, targetRepo);
  if (!canAccess) {
    return new Response(
      "Access denied: You are not a collaborator on this repository. " +
      "Only invited members of the repo can access the CMS.",
      { status: 403 },
    );
  }

  // Determine where to redirect after auth
  // DecapCMS expects to return to /admin/ after authentication
  const siteUrl = env.BASE_URL || `https://${url.hostname}`;
  const redirectTo = `${siteUrl}/admin/`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: redirectTo,
      "Set-Cookie": `decap_cms_token=${accessToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`,
    },
  });
}

/**
 * Check whether the authenticated user has push (or higher) access to the repo.
 * Uses the GitHub Collaborators API which returns 204 if the user is a collaborator.
 * Falls back to checking the /repos/:owner/:repo endpoint for the user's permissions.
 */
async function checkRepoAccess(token, repo) {
  // Step 1: Get the authenticated user's GitHub login
  const userRes = await fetch(`${GITHUB_API_URL}/user`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return false;
  const user = await userRes.json();
  const username = user.login;

  // Step 2: Check if they are a collaborator on the repo
  // GET /repos/:owner/:repo/collaborators/:username returns 204 if they are a collaborator
  const collabRes = await fetch(
    `${GITHUB_API_URL}/repos/${repo}/collaborators/${username}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  // 204 = user is a collaborator; 404/403 = not a collaborator
  if (collabRes.status === 204) return true;

  // Step 3: If the collaborator check fails due to token scope, check /repos/:owner/:repo
  // for the user's permission level. This catches org members who may not be explicit
  // collaborators but have access via team membership.
  const repoRes = await fetch(`${GITHUB_API_URL}/repos/${repo}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!repoRes.ok) return false;

  const repoData = await repoRes.json();

  // repoData.permissions is only available when the token has the repo scope
  // and the user has access. It returns { admin, push, pull }.
  // We require at least push access to write content.
  return repoData.permissions?.push === true;
}

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}
```

### 3.4 Understanding the OAuth Flow

```
User                  DecapCMS          CF Function (/api/auth)     GitHub OAuth          CF Function (/api/callback)     GitHub API
  │                     │                     │                        │                        │                          │
  │  Click "Login"      │                     │                        │                        │                          │
  │────────────────────▶│                     │                        │                        │                          │
  │                     │  Redirect to        │                        │                        │                          │
  │                     │  /api/auth          │                        │                        │                          │
  │                     │◀────────────────────│                        │                        │                          │
  │                     │                     │                        │                        │                          │
  │  Redirect to        │                     │                        │                        │                          │
  │  GitHub OAuth       │                     │                        │                        │                          │
  │  (repo in state)    │                     │                        │                        │                          │
  │◀──────────────────────────────────────────│                        │                        │                          │
  │                     │                     │                        │                        │                          │
  │  User authorizes    │                     │                        │                        │                          │
  │  the OAuth app      │                     │                        │                        │                          │
  │───────────────────────────────────────────────────────────────────▶│                        │                          │
  │                     │                     │                        │                        │                          │
  │  Redirect back      │                     │                        │                        │                          │
  │  to /api/callback   │                     │                        │                        │                          │
  │  with ?code=xxx     │                     │                        │                        │                          │
  │◀───────────────────────────────────────────────────────────────────│                        │                          │
  │                     │                     │                        │                        │                          │
  │                     │                     │              Exchange code for token            │                          │
  │                     │                     │                        │───────────────────────▶│                          │
  │                     │                     │                        │                        │                          │
  │                     │                     │              Return access_token                │                          │
  │                     │                     │                        │◀───────────────────────│                          │
  │                     │                     │                        │                        │                          │
  │                     │                     │                        │     Check user is      │                          │
  │                     │                     │                        │     repo collaborator  │                          │
  │                     │                     │                        │──────────────────────────────────────────────────▶│
  │                     │                     │                        │                        │                          │
  │                     │                     │                        │     204 / permissions  │                          │
  │                     │                     │                        │◀──────────────────────────────────────────────────│
  │                     │                     │                        │                        │                          │
  │  ⚠️ If not collab   │                     │                        │                        │                          │
  │  return 403         │                     │                        │                        │                          │
  │                     │                     │                        │                        │                          │
  │  Redirect to        │                     │                        │                        │                          │
  │  /admin/ with       │                     │                        │                        │                          │
  │  token cookie       │                     │                        │                        │                          │
  │◀──────────────────────────────────────────│                        │                        │                          │
```

> **Key difference:** After exchanging the code for a token, the callback function calls the GitHub API (`GET /repos/:owner/:repo/collaborators/:username`) to verify the user has access to the specific repository. Only repo collaborators (with push access or higher) receive the token cookie.

---

## Step 4: Add Environment Variables to Cloudflare Pages

### 4.1 Navigate to Environment Variables

```
Cloudflare Dashboard → Pages → <your project> → Settings → Environment variables
```

### 4.2 Add Production Variables

Add these for the **Production** environment:

| Variable | Value | Notes |
|---|---|---|
| `GITHUB_CLIENT_ID` | `Iv23...` (from Step 2.3) | Always visible in GitHub OAuth app settings |
| `GITHUB_CLIENT_SECRET` | `a1b2...` (from Step 2.3) | Treat like a password — never commit |
| `GITHUB_REPO` | `ORG_NAME/REPO_NAME` | **Required.** The repo to scope access to. Only collaborators of this repo can log in. |
| `BASE_URL` | `https://<project>.pages.dev` | Must match the callback URL. No trailing slash. |

### 4.3 Preview/Deploy Previews (Optional)

If you use Cloudflare's preview deployments for PR branches, add the same variables to the **Preview** environment. The `BASE_URL` will differ per preview, so consider using the Pages-provided `CF_PAGES_URL` environment variable in your functions instead:

```js
// In your function, you can use:
const baseUrl = env.BASE_URL || `https://${url.hostname}`;
// Cloudflare automatically provides this for preview deployments
```

**Important:** For OAuth to work on preview deployments, each preview URL must be added as an additional callback URL in the GitHub OAuth app settings. GitHub only allows one callback URL per OAuth app. Workarounds:

- Use a wildcard domain and configure the OAuth app callback as `https://*.pages.dev/api/callback` (GitHub supports wildcards in callback URLs)
- Create separate OAuth apps per environment (staging, production)
- Use a custom domain for production and add it as the sole callback URL

---

## Step 5: Configure DecapCMS for Private Org Repo

### 5.1 `public/admin/config.yml`

The backend configuration must point to the organization's private repo and use the `github` backend (not `git-gateway`):

```yaml
backend:
  name: github
  repo: ORG_NAME/REPO_NAME       # e.g., StaffinityAI/staffinity-ai
  branch: main
  base_url: https://<project>.pages.dev
  auth_endpoint: api/auth        # Cloudflare Function endpoint

site_url: https://<project>.pages.dev
display_url: https://<project>.pages.dev
logo_url: https://<project>.pages.dev/images/logo.png  # optional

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

**Critical differences from public repo / git-gateway:**

| Config | Public Repo | Private Org Repo (single-repo scope) |
|---|---|---|
| `backend.name` | `git-gateway` or `github` | `github` |
| `repo` | Not needed with `git-gateway` | Required: `ORG/REPO` |
| `base_url` | Not needed | Required: points to your Cloudflare site |
| `auth_endpoint` | Not needed | Required: `api/auth` |
| OAuth scope | `public_repo` (default) | `repo` (must be explicitly requested) |
| Repo membership check | N/A | **Required.** Cloudflare Function verifies collaborator status after token exchange |

### 5.2 `public/admin/index.html`

Standard DecapCMS admin page — the CDN approach is simplest:

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Content Manager</title>
</head>
<body>
  <script src="https://unpkg.com/decap-cms@^3.4.0/dist/decap-cms.js"></script>
</body>
</html>
```

Check the latest version: https://github.com/decaporg/decap-cms/releases

### 5.3 Understanding the OAuth Flow in DecapCMS

When a user visits `/admin/` and clicks "Login with GitHub":

1. DecapCMS reads `config.yml` → sees `backend.name: github`, `base_url`, `auth_endpoint`
2. DecapCMS redirects to `<base_url>/<auth_endpoint>` → `https://<project>.pages.dev/api/auth`
3. The Cloudflare Function at `functions/api/auth.js` fires — embeds the target repo (`GITHUB_REPO`) in the state parameter
4. It redirects to GitHub OAuth with `scope=repo` (because private repo)
5. User authorizes the org-owned OAuth app
6. GitHub redirects to `/api/callback` with a `code`
7. The Cloudflare Function exchanges the code for an access token
8. **The Cloudflare Function verifies the user is a collaborator on `GITHUB_REPO`** — calls `GET /repos/:owner/:repo/collaborators/:username` on GitHub API
9. If the user is **not** a collaborator, a 403 "Access denied" response is returned
10. If authorized, the token is stored in a cookie
11. User is redirected back to `/admin/`
12. DecapCMS reads the token from the cookie and uses it for API calls to GitHub

---

## Step 6: Cloudflare Build Configuration

### 6.1 Adjust Build Settings for Functions

Cloudflare automatically detects and deploys files in the `functions/` directory. No special configuration is needed, but ensure:

- The `functions/` directory is at the **project root** (same level as `package.json`), not inside `public/` or `src/`
- If your project root is a subdirectory (e.g., the Astro project is in `decapcms/`), the `functions/` dir goes inside that subdirectory

### 6.2 Build Settings in Cloudflare Dashboard

```
Build command:    npm run build
Build output:     dist
Root directory:   decapcms/   (if project is nested)
```

### 6.3 Re-deploy

After adding the functions and environment variables, trigger a new deployment:

```
Cloudflare Dashboard → Pages → <project> → Deployments → Deploy latest commit
```

Or push a new commit to trigger an automatic deployment.

---

## Step 7: Verify the Setup

### 7.1 Deploy Preview Check

Visit `https://<project>.pages.dev/admin/`:
- The DecapCMS admin UI should load
- Click "Login with GitHub"
- You should be redirected to GitHub's authorization page

### 7.2 Check the OAuth App Authorization

After login, verify in GitHub:
- Organization Settings → Third-party access → Authorized OAuth Apps
- The OAuth app should appear with access to the private repo

### 7.3 Verify Token Scope

The access token should have the `repo` scope for full private repo access:
- If users see "Not authorized" or "404 Not Found" when trying to load collections, the token likely has insufficient scope
- The token's scopes can be checked by calling `https://api.github.com/user` with `Authorization: Bearer <token>` in the response headers

### 7.4 Verify Repo-Only Access Restriction

**Test that non-collaborators are rejected:**
1. Ask a GitHub user who is **not** a collaborator on the repo to visit `/admin/` and log in
2. They should complete the GitHub OAuth authorization step
3. The callback function will check their membership and return a **403 "Access denied"** page
4. The token cookie is **not** set
5. The user is redirected to the error page instead of `/admin/`

**Test that collaborators are allowed:**
1. As a repo collaborator, visit `/admin/` and log in
2. The OAuth flow should complete successfully
3. You should be redirected to `/admin/` with the DecapCMS interface loaded
4. Collections from the private repo should appear

---

## Troubleshooting

### OAuth callback URL mismatch

**Error:** `The redirect_uri MUST match the registered callback URL`

**Fix:** Ensure the redirect URI in your `/api/auth.js` function exactly matches the "Authorization callback URL" in the GitHub OAuth app settings — including protocol (`https://`), no trailing slash.

### Private repo access denied

**Error:** DecapCMS loads but shows "Not Found" or empty collections for the private repo

**Fix chain:**
1. Verify the OAuth app was registered under the **organization**, not a personal account
2. Verify `scope: "repo"` is in the authorization URL in `auth.js`
3. Check that the user authorizing is a member of the organization
4. Check organization OAuth app access policies:
   ```
   GitHub → Organization Settings → Third-party access → Policy
   ```
   
   If set to "Restrict access", you must explicitly grant the OAuth app access to the organization and the specific repos.

### Repo membership check rejects everyone (403)

**Error:** Even repo collaborators get a 403 "Access denied" from `/api/callback`

**Fix chain:**
1. Verify `GITHUB_REPO` environment variable is set correctly in Cloudflare Pages (e.g., `StaffinityAI/staffinity-ai`)
2. Verify the `GITHUB_REPO` value in the env var **exactly matches** what the callback expects — case matters for GitHub API calls
3. Check the Cloudflare Function logs in the dashboard under **Pages → <project> → Functions → callback** to see the actual API response from GitHub
4. If using a GitHub App instead of an OAuth app, note that the token may not have sufficient permissions to call `/repos/:owner/:repo/collaborators/:username` — the OAuth app's `repo` scope is required
5. Temporarily enable debug output by logging the API responses:
6. ```
   // Add inside callback.js after the collaborator check:
   console.log("User:", username, "Repo:", repo, "Status:", collabRes.status, "Repo permissions:", repoData.permissions);
   ```

### Token not being passed to DecapCMS

**Symptom:** OAuth flow completes, user is redirected to `/admin/`, but DecapCMS shows "Not logged in"

**Check:**
1. The cookie name: DecapCMS expects a specific cookie or uses localStorage. The `base_url` + `auth_endpoint` flow is the recommended approach, but if using raw OAuth, DecapCMS may need the token passed differently.
2. Verify the cookie is set on the same domain as the site.
3. Check for HTTPS — cookies with `Secure` flag won't work on HTTP.

### Cloudflare Function not executing

**Symptom:** Visiting `/api/auth` returns a 404 or a static page

**Fix:**
1. Ensure `functions/api/auth.js` is at the project root (same directory as `package.json`), not inside `public/` or `dist/`.
2. Re-deploy after adding the function file.
3. Verify in Cloudflare Pages dashboard under "Functions" tab that the functions are listed.

---

## References

- [DecapCMS External OAuth Client Docs](https://decapcms.org/docs/external-oauth-clients/)
- [DecapCMS GitHub Backend Docs](https://decapcms.org/docs/github-backend/)
- [Cloudflare Pages Functions Documentation](https://developers.cloudflare.com/pages/functions/)
- [GitHub OAuth App Creation Guide](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)
- [GitHub Organization OAuth App Policies](https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions)
- Source article inspiration: [biralo.studio](https://biralo.studio/2024/11/17/decap-cms-with-cloudflare/) by Lukas Himsel
