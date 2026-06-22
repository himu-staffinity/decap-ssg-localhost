# AstroDecap SSG

A **static site generator** combining [Astro](https://astro.build) with [Decap CMS](https://decapcms.org) for Git-based content management, deployed to **Cloudflare Pages**.

Built with **Bun**, styled with **Tailwind CSS v4**, and powered by **Astro v7** content collections.

## Features

- **Astro SSG** — Fast static site generation with dynamic routing
- **Decap CMS** — Git-based CMS admin UI at `/admin/`
- **Blog collection** — Markdown posts with Zod-validated frontmatter
- **Tailwind CSS v4** — Utility-first styling via Vite plugin (no config file)
- **Cloudflare Pages** — Zero-config deployment

## Quick Start

```sh
bun install
bun run dev          # Start dev server at localhost:4321
bun run decap:dev    # Start Dev server + Decap CMS proxy
```

## Commands

| Command | Purpose |
|---|---|
| `bun run dev` | Astro dev server |
| `bun run build` | Build to `dist/` |
| `bun run preview` | Preview production build |
| `bun run decap-server` | Start Decap CMS proxy (port 8081) |
| `bun run decap:dev` | Proxy + Astro dev together |
| `bun run astro` | Access Astro CLI |

## Local CMS Development

1. `bun run decap:dev` — starts both the Decap proxy and Astro dev server.
2. Open `http://localhost:4321/admin/` to manage content.
3. Changes save directly to the local Git repo.

## Deployment

```sh
bun run build    # outputs to dist/
```

Connect the repo to **Cloudflare Pages** with:
- Build command: `bun run build`
- Output directory: `dist`
- Environment variable: `NODE_VERSION = 22.12.0`

## Project Structure

```
├── public/
│   ├── admin/             # Decap CMS UI + config
│   └── images/uploads/    # Media uploads
├── src/
│   ├── content.config.ts  # Content collections & Zod schemas
│   ├── content/blog/      # Blog markdown files
│   ├── pages/             # Astro routes
│   └── styles/global.css  # Tailwind entry point
└── astro.config.mjs       # Astro config
```
