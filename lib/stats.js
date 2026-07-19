const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');
const MAX_DOWNLOAD_LOG = 200;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function loadStats() {
  try {
    const raw = fs.readFileSync(STATS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      totalVisits: data.totalVisits || 0,
      uniqueVisitorIds: new Set(data.uniqueVisitorIds || []),
      downloads: data.downloads || [],
    };
  } catch {
    return { totalVisits: 0, uniqueVisitorIds: new Set(), downloads: [] };
  }
}

const stats = loadStats();
let saveScheduled = false;

function persist() {
  if (saveScheduled) return;
  saveScheduled = true;
  setTimeout(() => {
    saveScheduled = false;
    const serializable = {
      totalVisits: stats.totalVisits,
      uniqueVisitorIds: Array.from(stats.uniqueVisitorIds),
      downloads: stats.downloads,
    };
    fs.writeFile(STATS_FILE, JSON.stringify(serializable), () => {});
  }, 1000);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  });
  return cookies;
}

function trackVisit(req, res) {
  const cookies = parseCookies(req);
  let vid = cookies.qt_vid;
  if (!vid) {
    vid = crypto.randomUUID();
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `qt_vid=${vid}; Max-Age=${60 * 60 * 24 * 365}; Path=/; HttpOnly; SameSite=Lax${secure}`);
  }
  stats.totalVisits += 1;
  stats.uniqueVisitorIds.add(vid);
  persist();
}

function logDownload(entry) {
  stats.downloads.unshift({ ...entry, timestamp: Date.now() });
  if (stats.downloads.length > MAX_DOWNLOAD_LOG) stats.downloads.length = MAX_DOWNLOAD_LOG;
  persist();
}

function getStats() {
  return {
    totalVisits: stats.totalVisits,
    uniqueVisitors: stats.uniqueVisitorIds.size,
    downloads: stats.downloads,
  };
}

module.exports = { trackVisit, logDownload, getStats, parseCookies };
