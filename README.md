# QuickTube

A webapp for downloading YouTube videos (with quality selection) or extracting audio as MP3, built with Node/Express + yt-dlp.

Made by [Asif Ahsaan](https://github.com/asifahsaan).

## Requirements

- Node.js
- Python + [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`pip install yt-dlp`)
- [ffmpeg](https://ffmpeg.org/) on PATH (used to merge video/audio and extract MP3)

This session installed yt-dlp via pip and ffmpeg via `winget install Gyan.FFmpeg`. If `ffmpeg` isn't found after installing, open a **new terminal** so the updated PATH takes effect.

The server runs yt-dlp as `python -m yt_dlp` rather than the standalone `yt-dlp.exe`. This sidesteps Windows Application Control policies (Smart App Control, managed AppLocker/WDAC policies) that can block unsigned, pip-installed `.exe` launchers while still trusting `python.exe` itself. If you hit `Error: spawn UNKNOWN` in the server logs on Windows, confirm `python -m yt_dlp --version` works in your terminal.

## Setup

```
npm install
npm start
```

Then open http://localhost:3000

## How it works

1. Paste a YouTube URL and click **Fetch** — the server runs `yt-dlp -j` to get title/thumbnail/available resolutions.
2. Pick a quality (or "Audio only (MP3)") and click **Download**.
3. The browser opens a WebSocket to the server, which spawns `yt-dlp` to download (and ffmpeg to merge/convert), streaming live progress back.
4. On completion, a file link appears and the download is added to your local (browser `localStorage`) history.

Downloaded files are saved to `downloads/` and served at `/files/<name>`.

Each visitor also gets a private **My Downloads** list (collapsed by default, under the main flow) — it's stored in their own browser's `localStorage`, so no one else can see it.

## Admin dashboard

Visit `/admin.html` to see site-wide stats: total page views, unique visitors, and a log of every download (title, quality, time). This is separate from — and not visible in — the public page.

Protect it by setting an `ADMIN_PASSWORD` environment variable before starting the server:

```
# PowerShell
$env:ADMIN_PASSWORD = "your-password-here"
npm start
```

If `ADMIN_PASSWORD` isn't set, `/admin.html` login is disabled (server logs a warning on startup). Stats are stored in `data/stats.json` (gitignored) and persist across restarts, but are lost on redeploy on ephemeral hosts like Render's free tier.

## Deploying (Render.com)

This repo includes a `Dockerfile` (installs Node, yt-dlp, and ffmpeg) and a `render.yaml` blueprint.

1. Push this repo to GitHub (already done if you're reading this on GitHub).
2. On [render.com](https://render.com), sign in and click **New +** → **Blueprint**, then select this repo. Render will read `render.yaml` and configure a free Docker web service automatically — it will prompt you to enter a value for `ADMIN_PASSWORD` during setup.
   - Alternatively: **New +** → **Web Service** → select the repo → Render auto-detects the `Dockerfile`. Set `ADMIN_PASSWORD` manually under the service's **Environment** tab.
3. Deploy. Render assigns a public URL like `https://youtube-downloader-xxxx.onrender.com`.
4. Free tier notes: the service spins down after inactivity, so the first request after idling takes ~30s to wake up. Downloaded files live on ephemeral disk and are lost on redeploy/restart.

## Android app (standalone APK)

`android/` holds a native Android app (`com.asifahsaan.quicktube`) that downloads **on the phone itself**: no server or PC needed. It bundles yt-dlp, Python, ffmpeg and QuickJS through [youtubedl-android](https://github.com/yausername/youtubedl-android), and updates yt-dlp to the latest stable version on each launch.

- Finished files go to **Downloads/QuickTube**.
- In the YouTube app, **Share → QuickTube** sends a video straight to the app.
- Requires Android 10 or newer.

The APK is built in the cloud by GitHub Actions (`.github/workflows/android-apk.yml`) whenever `android/` changes on `main`, or by hand from **Actions → Android APK → Run workflow**. Download it from the run page under **Artifacts → quicktube-apk**, unzip it, and install the `.apk` on your phone (allow "Install unknown apps" when asked).

Each build is signed with a fresh debug key, so uninstall the old version before installing a newer build.

## Installing as a web app (PWA)

QuickTube is a Progressive Web App (PWA) — no app store needed.

1. Open your deployed QuickTube URL in **Chrome** (or Samsung Internet) on your phone.
2. Tap the **Install App** button in the header, or use the browser menu (⋮) → **Add to Home screen** / **Install app**.
3. It installs with its own icon and opens full-screen, like a native app, and works over your normal connection (it still needs the server — this isn't an offline downloader).

This also works on desktop Chrome/Edge (look for the install icon in the address bar).

## Notes

- Only use this for videos you have the right to download; downloading YouTube content may violate YouTube's Terms of Service depending on your use case.
