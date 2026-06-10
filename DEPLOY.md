# face-cloud — deploy guide

## local dev

```bash
cd face-cloud
npm install
npm run dev
```

Open http://localhost:5173/face-cloud/ — allow camera when prompted.

---

## push to GitHub

```bash
cd face-cloud
git init
git add .
git commit -m "init: face cloud point portrait"
git remote add origin git@github.com:YOUR_USERNAME/face-cloud.git
git push -u origin main
```

---

## deploy to Vercel (easiest — zero config, no base path headaches)

1. Go to vercel.com, import the `face-cloud` GitHub repo
2. Framework: **Vite** (auto-detected)
3. Before deploying, update `vite.config.js`: change `base: '/face-cloud/'` to `base: '/'`
4. Deploy — Vercel gives you a URL like `face-cloud.vercel.app`

---

## embed on karendettmar.com (Astro)

Add a new page at `src/pages/face-cloud.astro`:

```astro
---
// src/pages/face-cloud.astro
import Layout from '../layouts/Layout.astro';
---
<Layout title="face cloud">
  <iframe
    src="https://face-cloud.vercel.app"
    style="width:100%; height:100vh; border:none;"
    allow="camera"
    title="face cloud — point cloud portrait"
  />
</Layout>
```

Or link directly to the Vercel URL from your portfolio project card.
The `allow="camera"` attribute is required for the iframe webcam to work.

---

## GitHub Pages (alternative)

1. Keep `base: '/face-cloud/'` in `vite.config.js`
2. Make sure `"homepage"` in package.json matches: `"https://YOUR_USERNAME.github.io/face-cloud"`
3. Run: `npm run deploy`
4. In GitHub repo settings, set Pages source to `gh-pages` branch

GitHub Pages is slower to update and requires the base path to exactly match the repo name.
Vercel is the better option for a portfolio demo.
