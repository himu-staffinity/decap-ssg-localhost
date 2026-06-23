const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";

export function onRequest(context) {
  const { env } = context;
  const clientId = env.GITHUB_CLIENT_ID;

  if (!clientId) {
    return new Response("GITHUB_CLIENT_ID not configured", { status: 500 });
  }

  const baseUrl = env.BASE_URL;
  const redirectUri = `${baseUrl}/api/callback`;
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

  const authorizeUrl = `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizeUrl,
      "Set-Cookie": `oauth_state=${btoa(state)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=300`,
    },
  });
}
