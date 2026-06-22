# Setting Up AstroJS with Decap CMS

This guide walks through integrating [Decap CMS](https://decapcms.org) (formerly Netlify CMS) with an [Astro](https://astro.build) project, configured to produce a `dist/` build output.

## Overview

Decap CMS is an open-source, Git-based content management system that adds an admin UI (typically at `/admin`) to your static site. Content is stored as Markdown files in your Git repository. When used with Astro, Decap CMS allows editors to manage content directly from the deployed site, committing changes to your source repo.

## Prerequisites

- [Bun](https://bun.sh) (latest version)
- An Astro project (or create one fresh)
- A Git repository (GitHub, GitLab, or Bitbucket)

## 1. Create or Use an Existing Astro Project

All code lives inside the `decapcms/` directory. Create the Astro project there:

```bash
# Create a new Astro project inside decapcms/
bun create astro ./decapcms

# Navigate into the project
cd decapcms
```

## 2. Add the Admin Folder

Astro serves static files from the `public/` directory. Create the admin folder structure:

```
public/
  admin/
    index.html
    config.yml
```

## 3. Create the Admin HTML Page

`public/admin/index.html` is the entry point for the CMS. Users visit `yoursite.com/admin/` to access it.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <title>Content Manager</title>
  </head>
  <body>
    <script src="https://unpkg.com/decap-cms@^3.1.2/dist/decap-cms.js"></script>
  </body>
</html>
```

Alternatively, install the Decap CMS package:

```bash
bun add decap-cms-app
```

Then create `src/pages/admin.html` with a module import:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <link href="config.yml" type="text/yaml" rel="cms-config-url" />
    <title>Content Manager</title>
  </head>
  <body>
    <script type="module">
      import CMS from "decap-cms-app";
      CMS.init();
    </script>
  </body>
</html>
```

## 4. Configure Decap CMS

`public/admin/config.yml` is the heart of Decap CMS. Below is a minimal configuration for a GitHub-backed blog:

```yaml
backend:
  name: git-gateway
  branch: main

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
      - { label: "Featured Image", name: "thumbnail", widget: "image" }
      - { label: "Body", name: "body", widget: "markdown" }
```

### Key settings

| Setting | Description |
|---|---|
| `backend` | Git provider and branch to commit to |
| `media_folder` | Where uploaded files are stored in the repo |
| `public_folder` | The `src` path used for uploaded media on the live site |
| `collections` | Defines content types, folder paths, and field schemas |

For other backends (GitLab, Bitbucket, local proxy), see the [Decap CMS backend docs](https://decapcms.org/docs/choosing-a-backend/).

## 5. Configure Astro to Output to `dist/`

Astro outputs the production build to `dist/` by default. To explicitly set or verify this, edit `astro.config.mjs`:

```js
import { defineConfig } from "astro/config";

export default defineConfig({
  outDir: "./dist",
  // site: "https://example.com", // Required for absolute URLs
});
```

If you placed `admin.html` in `src/pages/`, Astro will route it at `/admin`. If you placed it in `public/admin/`, it's served as a static file at `/admin/index.html`.

## 6. Build the Project

```bash
bun run build
```

The static output will be written to `dist/`:

```
dist/
  admin/
    index.html
  index.html
  ...
```

## 7. Run Locally (Development)

```bash
bun run dev
```

For local CMS development with a local Git repository, use the Decap proxy:

```bash
bunx decap-server
```

Then set your backend in `config.yml` to:

```yaml
backend:
  name: proxy
  proxy_url: http://localhost:8081/api/v1
  branch: main
```

## 8. Authentication

### Netlify Identity (recommended for Netlify hosting)

1. Enable Identity in your Netlify dashboard
2. Add the Netlify Identity Widget to your admin page:

```html
<script src="https://identity.netlify.com/v1/netlify-identity-widget.js"></script>
```

### External OAuth (for other hosting providers)

Use the [External OAuth Client](https://decapcms.org/docs/external-oauth-clients/) approach for non-Netlify deployments.

## 9. Deployment

Deploy the `dist/` folder to any static host:

```bash
# Example: deploy to Netlify via CLI
bunx netlify deploy --prod --dir=dist
```

The CMS will be available at `https://yoursite.com/admin/`.

## Folder Structure (Complete Example)

```
.                            # repo root
├── .gitignore               # ignores node_modules, bun.lock, dist
├── decapcms/
│   ├── public/
│   │   ├── admin/
│   │   │   ├── index.html
│   │   │   └── config.yml
│   │   └── images/
│   │       └── uploads/
│   ├── src/
│   │   ├── content/
│   │   │   └── blog/
│   │   │       └── hello-world.md
│   │   └── pages/
│   │       └── index.astro
│   ├── astro.config.mjs
│   ├── bun.lock
│   └── package.json
```

## .gitignore

Create a `.gitignore` at the repo root to keep the repository clean:

```gitignore
node_modules/
bun.lock
dist/
.DS_Store
```

The `node_modules/` and `bun.lock` are Bun's dependency artifacts — they should never be committed. The `dist/` folder is the build output and is regenerated on every build.

## References

- [Decap CMS Documentation](https://decapcms.org/docs/)
- [Decap CMS Install Guide](https://decapcms.org/docs/install-decap-cms/)
- [Decap CMS Configuration](https://decapcms.org/docs/configure-decap-cms/)
- [Astro Documentation](https://docs.astro.build)
- [Astro + Decap CMS Guide](https://docs.astro.build/en/guides/cms/decap-cms/)
