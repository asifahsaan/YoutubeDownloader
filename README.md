# YouTube Downloader

A simple webapp for downloading YouTube videos (with quality selection) or extracting audio as MP3, built with Node/Express + yt-dlp.

## Requirements

- Node.js
- Python + [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`pip install yt-dlp`)
- [ffmpeg](https://ffmpeg.org/) on PATH (used to merge video/audio and extract MP3)

This session installed yt-dlp via pip and ffmpeg via `winget install Gyan.FFmpeg`. If `ffmpeg` isn't found after installing, open a **new terminal** so the updated PATH takes effect.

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

## Notes

- Only use this for videos you have the right to download; downloading YouTube content may violate YouTube's Terms of Service depending on your use case.
