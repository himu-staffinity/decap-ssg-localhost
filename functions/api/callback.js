const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_URL = "https://api.github.com";

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

async function checkRepoAccess(token, repo) {
  const userRes = await fetch(`${GITHUB_API_URL}/user`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log("[checkRepoAccess] GET /user status:", userRes.status);
  if (!userRes.ok) {
    console.log("[checkRepoAccess] /user failed, body:", await userRes.text());
    return false;
  }
  const user = await userRes.json();
  console.log("[checkRepoAccess] user.login:", user.login);

  const collabRes = await fetch(
    `${GITHUB_API_URL}/repos/${repo}/collaborators/${user.login}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  console.log("[checkRepoAccess] GET /collaborators status:", collabRes.status);

  if (collabRes.status === 204) {
    console.log("[checkRepoAccess] user IS a direct collaborator");
    return true;
  }

  if (collabRes.status === 404) {
    console.log("[checkRepoAccess] user NOT a direct collaborator, checking repo permissions...");
  } else {
    const collabBody = await collabRes.text();
    console.log("[checkRepoAccess] /collaborators unexpected status, body:", collabBody);
  }

  const repoRes = await fetch(`${GITHUB_API_URL}/repos/${repo}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log("[checkRepoAccess] GET /repo status:", repoRes.status);
  if (!repoRes.ok) {
    console.log("[checkRepoAccess] /repo failed, body:", await repoRes.text());
    return false;
  }
  const repoData = await repoRes.json();
  console.log("[checkRepoAccess] repo permissions:", JSON.stringify(repoData.permissions));
  const hasPush = repoData.permissions?.push === true;
  console.log("[checkRepoAccess] hasPush:", hasPush);
  return hasPush;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = extractCookie(request.headers.get("Cookie"), "oauth_state");

  if (!state || state !== cookieState) {
    return new Response("Invalid state parameter — possible CSRF attack", { status: 403 });
  }

  if (!code) {
    return new Response("Missing authorization code", { status: 400 });
  }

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
  console.log("[callback] targetRepo:", targetRepo, "clientId set:", !!clientId, "clientSecret set:", !!clientSecret);
  if (!clientId || !clientSecret) {
    return new Response("OAuth credentials not configured", { status: 500 });
  }

  const baseUrl = env.BASE_URL;
  const tokenResponse = await fetch(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: `${baseUrl}/api/callback`,
    }),
  });

  const tokenData = await tokenResponse.json();
  if (tokenData.error) {
    return new Response(`OAuth error: ${tokenData.error_description || tokenData.error}`, { status: 400 });
  }

  const accessToken = tokenData.access_token;

  const canAccess = await checkRepoAccess(accessToken, targetRepo);
  if (!canAccess) {
    return new Response(
      "Access denied: You are not a collaborator on this repository. Only invited members of the repo can access the CMS.",
      { status: 403 },
    );
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${baseUrl}/admin/`,
      "Set-Cookie": `decap_cms_token=${accessToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`,
    },
  });
}
