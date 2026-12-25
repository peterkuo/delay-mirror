# Delay Mirror

A private, offline delayed camera mirror for checking the back of your hair, outfits, posture, or movement form — choose a **3s, 5s, or 10s** delay, turn around, and look back at yourself moments ago.

**Live site:** <https://peterkuo.github.io/delay-mirror/>  
**More apps:** [Web App Directory](https://peterkuo.github.io/webApps/)

## Features

- **3s / 5s / 10s delay** (default **5s**, strictly capped at **10s**) with a dimmed live preview and amber progress bar while the buffer fills.
- **Strict RAM Ring Buffer** capped at **480p / 15 fps / 10s** (~5–10 MB maximum using adaptive JPEG blobs in memory) to keep iOS Safari stable and fast.
- **Pause, frame-by-frame scrub & step** (`‹` / `›` or `←` / `→`), **front/rear camera flip**, **horizontal mirror toggle** (works even while paused), and **1×–3× zoom + drag pan** (button, double-tap, wheel, or pinch).
- **Offline Test Scene** with an optical sweep clock and rotating silhouette so anyone without a camera (or on HTTP previews) can verify delay, mirroring, scrubbing, and zoom.
- **Zero uploads, zero album saves**: video never leaves device RAM and is released immediately when you stop or leave the page.
- **18 languages** with Automatic browser primary-language detection (falling back to English if unsupported) and RTL layout for Arabic.
- **Desktop shortcuts**: `Space` pause/resume, `←`/`→` step frame, `1`/`2`/`3` delay, `M` mirror, `Z` zoom, `C` switch camera, `Esc` close dialog or reset zoom, `?` help, `Ctrl/⌘+S` download offline HTML.

## Privacy & Page views

Camera frames live strictly inside a local RAM Canvas Ring Buffer and are never recorded, saved to Photos, or uploaded. Preferences (language, default delay, default front/rear mirroring) are stored locally in browser storage with `schemaVersion: 1`.

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/delay-mirror/`. The request uses a fixed title and a random cache buster and excludes URL parameters, fragments, camera state, and user settings. Local previews, offline launches, and downloaded HTML skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy. Use **? → Check for updates and install** in the installed app to upgrade it.

With the page focused, press `Ctrl+S` / `⌘S` or click **? → Download offline HTML** to save a fixed single-file copy that never auto-updates. Note that the offline HTML file supports **Test scene** everywhere; live camera access requires a secure context (`https://` or `localhost`).

For **iPhone / iPad**, open the site in Safari and tap **Share → Add to Home Screen → Add**. For **Android**, open Chrome’s `⋮` menu and choose **Install** or **Add to Home screen**.

## Version history

Open **? → Version history** while online to open or download earlier releases in isolated storage without affecting the current app.

## Development

Requires Node.js 22.15+ (or 24+) and Git. Run from the project root:

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Publish via `node tools/publish.mjs` (or from sibling `webapp-kit`: `node tools/publish-app.mjs delay-mirror --publish --queue`).

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
