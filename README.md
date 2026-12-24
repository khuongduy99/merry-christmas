# Nocturne — Animated Christmas Tree

A cinematic 3D Christmas tree experience with chapters, music, and holiday magic. Built with Three.js and a lot of holiday spirit.

This is a complete redesign of [xmas-tree](https://github.com/qbao0111/xmas-tree) with:
- **New visual identity** — midnight ink, aurora mint, champagne & rose palette; Cormorant Garamond + Be Vietnam Pro typography; cinematic vignette; chapter rail navigation
- **Performance optimizations** — object-pooled fireworks, zero per-frame allocations, adaptive DPR, dt clamping, visibility API pause, optimized 3D model (1 MB meshopt-compressed)
- **Mouse/Touch controls** — drag to rotate, tap photos to focus, chapter bar (I–VI) for all modes, keyboard shortcuts
- **Realistic cat model** — British Shorthair-style cat replaces the original dog model in Festive mode, with animation

---

## Quick start (local)

**Requirements:** [Node.js](https://nodejs.org) LTS

```bash
# Clone or download this folder
cd xmas-tree-nocturne

# Start the local server
npm start
# or: node server.js
```

The browser opens automatically at `http://localhost:3000`.

- Click **Mở lá thư** to enter.
- Drag to rotate the tree, use the chapter bar at the bottom, or press `1`–`6` on keyboard.
- Click **⚙** to customise photos, music, and greetings.

### Without Node.js

Open `index.html` with any static file server (e.g. VS Code Live Server, `python -m http.server`). Settings editing is disabled without the Node server, but everything else works.

---

## Controls

| Control | Effect |
|---|---|
| Drag (mouse / touch) | Rotate tree |
| Click / tap photo | Zoom into a photo; tap again to unzoom |
| Chapter bar I–VI | Switch between modes |
| Keyboard `1`–`6` | Switch chapters |
| Keyboard `N` | Reveal the gift image |
| ↻ Replay button | Start from the beginning |

---

## Deploy on GitHub Pages (free)

1. Push this folder to a GitHub repository.
2. Go to **Settings → Pages → Source: GitHub Actions**.
3. The included `.github/workflows/deploy.yml` will auto-deploy on every push to `main`.
4. Your site will be live at `https://<user>.github.io/<repo>/`.

> **Note:** The `.nojekyll` file is already included. All asset paths are relative, so no base URL configuration is needed.

### Large files

The 3D cat model (`cat.opt.glb`, ~1 MB, meshopt-compressed) is the active model. The original dog models (`longcat1.glb`, `longcat2.glb`) from the source project are still in the repo for reference but unused — you can safely delete them to save ~44 MB.

---

## Customisation

Click **⚙ Settings** (requires the Node server):

| Setting | Location |
|---|---|
| Recipient name | `config.json` → `recipient` |
| Wish text | `config.json` → `wish` |
| Signature | `config.json` → `signature` |
| Leaf colour | `config.json` → `leafColor` |
| Photos | `assets/photos/` |
| Music | `assets/music/` |

You can also edit `config.json` directly or drop files into the asset folders.

---

## Project structure

```
├── index.html              # Entry point
├── src/
│   ├── main.js             # Three.js engine, gestures, all logic
│   └── styles.css          # Visual identity
├── server.js               # Local dev server with Settings API
├── config.json             # User preferences
├── assets/
│   ├── photos/             # Your photos
│   ├── music/              # Your music
│   ├── cat.opt.glb         # Animated cat model (1 MB, meshopt)
│   └── nick.png            # Gift image
├── .nojekyll               # GitHub Pages config
├── .github/workflows/      # Auto-deploy workflow
├── start.bat / start.command
└── package.json
```

---

## Performance notes

- **60 FPS target** on desktop; adaptive quality on mobile
- Pixel ratio capped at 2 (desktop) / 1.5 (mobile)
- Fireworks use object pooling (no GC pressure)
- Particle updates use reusable `Vector3` / `Matrix4` (zero allocations per frame)
- Animation pauses when tab is hidden (Visibility API)
- Delta time clamped to 100 ms to prevent physics explosion after tab switch
- 3D cat model: meshopt-compressed, ~26k triangles, 512² textures, ~1 MB

---

## Credits

- Original project: [qbao0111/xmas-tree](https://github.com/qbao0111/xmas-tree)
- Three.js, gifuct-js
- Fonts: Cormorant Garamond, Be Vietnam Pro (Google Fonts)
- Cat 3D model: Bengal Cat by osmanarici2004_1, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) via [Objaverse](https://objaverse.allenai.org/)
