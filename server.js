const express = require('express');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const stats = require('./lib/stats');
const adminAuth = require('./lib/adminAuth');

const app = express();
const PORT = process.env.PORT || 3000;
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');

if (!fs.existsSync(DOWNLOADS_DIR)) fs.mkdirSync(DOWNLOADS_DIR);

app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use(express.json());

// Track visits to the main page only (not every asset/API request)
app.use((req, res, next) => {
  if (req.method === 'GET' && (req.path === '/' || req.path === '/index.html')) {
    stats.trackVisit(req, res);
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/files', express.static(DOWNLOADS_DIR));

// Run yt-dlp as a Python module rather than the standalone yt-dlp.exe.
// On Windows, tools like Smart App Control / AppLocker can block unsigned,
// pip-installed .exe launchers while still allowing the trusted python.exe
// to run the same code as a module.
const PYTHON_CMD = process.platform === 'win32' ? 'python' : 'python3';
// YouTube now requires a JavaScript runtime to solve its player challenges;
// without one, downloads fail with HTTP 403. Node is always present here.
const YTDLP_BASE_ARGS = ['--js-runtimes', `node:${process.execPath}`, '--no-update'];
function spawnYtDlp(args) {
  return spawn(PYTHON_CMD, ['-m', 'yt_dlp', ...YTDLP_BASE_ARGS, ...args]);
}

// --- simple in-memory rate limiting (per-IP, sliding window) ---
function makeRateLimiter(windowMs, max) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const timestamps = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= max) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
    }
    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}

const infoLimiter = makeRateLimiter(5 * 60 * 1000, 20); // 20 lookups / 5 min / IP

// Cap simultaneous downloads so a shared free instance can't be overwhelmed
const MAX_CONCURRENT_DOWNLOADS = 3;
const activeDownloadsByIp = new Map();
let activeDownloadsTotal = 0;
const MAX_DOWNLOADS_PER_IP = 1;

function isValidYoutubeUrl(url) {
  try {
    const u = new URL(url);
    return ['www.youtube.com', 'youtube.com', 'youtu.be', 'm.youtube.com'].includes(u.hostname);
  } catch {
    return false;
  }
}

// Fetch video metadata + available resolutions
app.post('/api/info', infoLimiter, (req, res) => {
  const { url } = req.body || {};
  if (!url || !isValidYoutubeUrl(url)) {
    return res.status(400).json({ error: 'Please provide a valid YouTube URL.' });
  }

  const proc = spawnYtDlp(['-j', '--no-playlist', url]);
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
      // Use whatever heights this video actually offers (works for both
      // landscape videos and vertical Shorts, which use non-standard heights
      // like 1920/1280/854 instead of 1080/720/480).
      const resolutions = Array.from(
        new Set(
          (info.formats || [])
            .filter((f) => f.vcodec && f.vcodec !== 'none' && f.height)
            .map((f) => f.height)
        )
      ).sort((a, b) => b - a);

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

const adminLoginLimiter = makeRateLimiter(15 * 60 * 1000, 10); // 10 attempts / 15 min / IP

app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  const { password } = req.body || {};
  const token = adminAuth.login(password || '');
  if (!token) return res.status(401).json({ error: 'Incorrect password.' });
  res.setHeader('Set-Cookie', adminAuth.cookieHeader(token));
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  const cookies = stats.parseCookies(req);
  adminAuth.logout(cookies.qt_admin);
  res.setHeader('Set-Cookie', adminAuth.clearCookieHeader());
  res.json({ ok: true });
});

app.get('/api/admin/stats', adminAuth.requireAdmin, (req, res) => {
  res.json(stats.getStats());
});

const server = app.listen(PORT, () => {
  console.log(`QuickTube running at http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.warn('ADMIN_PASSWORD is not set — /admin login will be disabled until it is.');
  }
});

// Delete downloaded files older than 1 hour so disk usage doesn't grow unbounded
const FILE_MAX_AGE_MS = 60 * 60 * 1000;
setInterval(() => {
  fs.readdir(DOWNLOADS_DIR, (err, files) => {
    if (err) return;
    const now = Date.now();
    files.forEach((file) => {
      if (file === '.gitkeep') return;
      const filePath = path.join(DOWNLOADS_DIR, file);
      fs.stat(filePath, (err, stats) => {
        if (err) return;
        if (now - stats.mtimeMs > FILE_MAX_AGE_MS) fs.unlink(filePath, () => {});
      });
    });
  });
}, 15 * 60 * 1000);

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const ip = req.socket.remoteAddress;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return ws.send(JSON.stringify({ type: 'error', message: 'Invalid request.' }));
    }

    const { url, mode, height, title } = msg; // mode: 'video' | 'audio'
    if (!url || !isValidYoutubeUrl(url)) {
      return ws.send(JSON.stringify({ type: 'error', message: 'Invalid YouTube URL.' }));
    }

    const ipActive = activeDownloadsByIp.get(ip) || 0;
    if (ipActive >= MAX_DOWNLOADS_PER_IP) {
      return ws.send(JSON.stringify({ type: 'error', message: 'You already have a download in progress. Please wait for it to finish.' }));
    }
    if (activeDownloadsTotal >= MAX_CONCURRENT_DOWNLOADS) {
      return ws.send(JSON.stringify({ type: 'error', message: 'Server is busy right now. Please try again in a moment.' }));
    }
    activeDownloadsByIp.set(ip, ipActive + 1);
    activeDownloadsTotal += 1;
    let slotReleased = false;
    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      activeDownloadsTotal -= 1;
      const current = activeDownloadsByIp.get(ip) || 1;
      if (current <= 1) activeDownloadsByIp.delete(ip);
      else activeDownloadsByIp.set(ip, current - 1);
    };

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

    const proc = spawnYtDlp(args);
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
    let stderrText = '';
    proc.stderr.on('data', (chunk) => {
      stderrText = (stderrText + chunk.toString()).slice(-4000);
    });

    proc.on('close', (code) => {
      releaseSlot();
      if (code !== 0 || !finalFile) {
        const errorLine = stderrText.split(/\r?\n/).filter((l) => l.startsWith('ERROR')).pop();
        console.error(`Download failed (exit ${code}) for ${url}: ${errorLine || stderrText.slice(-500)}`);
        const message = /HTTP Error 403/.test(stderrText)
          ? 'YouTube blocked this download (403). Please try again in a moment.'
          : 'Download failed.';
        return ws.send(JSON.stringify({ type: 'error', message }));
      }
      const filename = path.basename(finalFile);
      stats.logDownload({
        title: (title || filename).slice(0, 200),
        mode: mode === 'audio' ? 'audio' : 'video',
        quality: mode === 'audio' ? 'MP3' : `${Number(height) || 1080}p`,
      });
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
      releaseSlot();
    });
  });
});
