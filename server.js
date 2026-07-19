const express = require('express');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');

if (!fs.existsSync(DOWNLOADS_DIR)) fs.mkdirSync(DOWNLOADS_DIR);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/files', express.static(DOWNLOADS_DIR));

const RESOLUTIONS = [2160, 1440, 1080, 720, 480, 360, 240, 144];

function isValidYoutubeUrl(url) {
  try {
    const u = new URL(url);
    return ['www.youtube.com', 'youtube.com', 'youtu.be', 'm.youtube.com'].includes(u.hostname);
  } catch {
    return false;
  }
}

// Fetch video metadata + available resolutions
app.post('/api/info', (req, res) => {
  const { url } = req.body || {};
  if (!url || !isValidYoutubeUrl(url)) {
    return res.status(400).json({ error: 'Please provide a valid YouTube URL.' });
  }

  const proc = spawn('yt-dlp', ['-j', '--no-playlist', url]);
  let stdout = '';
  let stderr = '';

  proc.stdout.on('data', (d) => (stdout += d));
  proc.stderr.on('data', (d) => (stderr += d));

  proc.on('close', (code) => {
    if (code !== 0 || !stdout) {
      return res.status(500).json({ error: 'Could not fetch video info.', details: stderr.slice(-500) });
    }
    try {
      const info = JSON.parse(stdout);
      const availableHeights = new Set(
        (info.formats || [])
          .filter((f) => f.vcodec && f.vcodec !== 'none' && f.height)
          .map((f) => f.height)
      );
      const resolutions = RESOLUTIONS.filter((h) => availableHeights.has(h));

      res.json({
        title: info.title,
        thumbnail: info.thumbnail,
        duration: info.duration,
        uploader: info.uploader,
        resolutions,
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to parse video info.' });
    }
  });
});

const server = app.listen(PORT, () => {
  console.log(`YouTube Downloader running at http://localhost:${PORT}`);
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return ws.send(JSON.stringify({ type: 'error', message: 'Invalid request.' }));
    }

    const { url, mode, height } = msg; // mode: 'video' | 'audio'
    if (!url || !isValidYoutubeUrl(url)) {
      return ws.send(JSON.stringify({ type: 'error', message: 'Invalid YouTube URL.' }));
    }

    const id = crypto.randomBytes(6).toString('hex');
    const outputTemplate = path.join(DOWNLOADS_DIR, `${id}-%(title)s.%(ext)s`);

    let args;
    if (mode === 'audio') {
      args = ['-f', 'bestaudio', '-x', '--audio-format', 'mp3', '--audio-quality', '0'];
    } else {
      const h = Number(height) || 1080;
      args = ['-f', `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]`, '--merge-output-format', 'mp4'];
    }
    args.push('--restrict-filenames', '--newline', '-o', outputTemplate, '--no-playlist', url);

    const proc = spawn('yt-dlp', args);
    let finalFile = null;

    ws.send(JSON.stringify({ type: 'started', id }));

    const handleLine = (line) => {
      const progressMatch = line.match(/\[download\]\s+([\d.]+)% of/);
      if (progressMatch) {
        ws.send(JSON.stringify({ type: 'progress', percent: parseFloat(progressMatch[1]) }));
        return;
      }
      const destMatch = line.match(/\[(?:download|ExtractAudio|Merger)\]\s+(?:Destination:|Merging formats into)\s+"?([^"\n]+)"?/);
      if (destMatch) {
        finalFile = destMatch[1].trim();
      }
    };

    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      lines.forEach(handleLine);
    });
    proc.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
    });

    proc.on('close', (code) => {
      if (code !== 0 || !finalFile) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Download failed.' }));
      }
      const filename = path.basename(finalFile);
      ws.send(
        JSON.stringify({
          type: 'done',
          filename,
          fileUrl: `/files/${encodeURIComponent(filename)}`,
        })
      );
    });

    ws.on('close', () => {
      if (proc.exitCode === null) proc.kill();
    });
  });
});
