# Astro SSG + Decap CMS — AI Agent Guide

## Project Overview

This is an **Astro v7** static site generator integrated with **Decap CMS v3** (Git-based CMS). Uses **Tailwind CSS v4** (Vite plugin, no config file needed) and **Bun** as package manager. Deployment target: **Cloudflare Pages**.

## Directory Structure

```
├── functions/
│   └── api/
│       ├── auth.js              # GitHub OAuth initiation (Cloudflare Function)
│       └── callback.js          # GitHub OAuth callback (Cloudflare Function)
├── public/
│   ├── admin/
│   │   ├── config.yml          # Decap CMS configuration (collections, backend)
│   │   └── index.html           # Decap CMS admin UI (CDN-loaded)
│   └── images/uploads/          # Media uploads destination
├── src/
│   ├── content.config.ts        # Content collections (Astro v5+ API)
│   ├── content/blog/            # Blog markdown files
│   ├── pages/
│   │   ├── index.astro           # Blog listing page
│   │   └── blog/[...slug].astro # Dynamic blog detail pages
│   └── styles/global.css        # Tailwind v4 entry (@import "tailwindcss")
└── astro.config.mjs             # Astro config with Tailwind Vite plugin
```

## Key Architecture

- **Content collections**: Defined in `src/content.config.ts` using `astro:content` + Zod schema. Blog posts are `.md` files in `src/content/blog/`.
- **Routing**: Blog listing at `/`, dynamic detail pages at `/blog/[slug]/` via `getStaticPaths`.
- **Decap CMS**: Admin UI at `/admin` (CDN). Local dev uses proxy backend (port 8081). Production uses `github` backend with Cloudflare Pages Functions handling OAuth.

## Commands

| Command | Purpose |
|---|---|
| `bun run dev` | Start Astro dev server |
| `bun run build` | Build to `dist/` |
| `bun run preview` | Preview production build locally |
| `bun run decap-server` | Start Decap CMS proxy (port 8081) |
| `bun run decap:dev` | Start both proxy + Astro dev concurrently |
| `bun run astro` | Access Astro CLI |

When starting the dev server for agent work, use background mode:

```
astro dev --background
```

Manage with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Decap CMS Local Development

1. Run `bun run decap:dev` to start both the proxy and Astro dev server.
2. Visit `http://localhost:4321/admin/` to access the CMS admin UI.
3. Content changes are saved directly to local Git repository.
4. **For local dev**: Comment out the `github` backend block in `public/admin/config.yml` and uncomment the `proxy` block.

## Production (Cloudflare Pages + GitHub OAuth)

1. **Create a GitHub OAuth App**:
   - Go to GitHub Settings → Developer Settings → [OAuth Apps](https://github.com/settings/developers)
   - Create a new OAuth App
   - Homepage URL: `https://your-site.pages.dev`
   - Authorization callback URL: `https://your-site.pages.dev`

2. **Set Cloudflare Pages environment variables**:
   - `GITHUB_CLIENT_ID` — the Client ID from your GitHub OAuth App
   - `GITHUB_CLIENT_SECRET` — the Client Secret from your GitHub OAuth App

3. **Update `public/admin/config.yml`**:
   - Set `repo` to `your-org/your-repo`
   - Set `site_domain` and `base_url` to your Cloudflare Pages URL

4. **Deploy** — Cloudflare automatically deploys the `functions/` directory as Pages Functions.

## Tailwind CSS v4 Notes

- No `tailwind.config.js` needed. Configuration is done via CSS with `@import "tailwindcss"`.
- The `@tailwindcss/vite` plugin is configured in `astro.config.mjs`.

## Deployment to Cloudflare Pages

1. Run `bun run build` to produce the `dist/` directory.
2. Connect the Git repository to Cloudflare Pages.
3. Set build command: `bun run build`
4. Set build output directory: `dist`
5. Set `NODE_VERSION` env variable to `22.12.0` (matches `engines` in package.json).
6. Set environment variables `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in Cloudflare Pages dashboard.

## Documentation

- Astro: https://docs.astro.build
- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- Decap CMS: https://decapcms.org/docs/
- Local Decap CMS proxy docs: `docs/decapcms-docs.md`
