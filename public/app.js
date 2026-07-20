const urlInput = document.getElementById('urlInput');
const fetchBtn = document.getElementById('fetchBtn');
const errorMsg = document.getElementById('errorMsg');
const videoCard = document.getElementById('videoCard');
const thumbnail = document.getElementById('thumbnail');
const videoTitle = document.getElementById('videoTitle');
const videoUploader = document.getElementById('videoUploader');
const qualitySelect = document.getElementById('qualitySelect');
const downloadBtn = document.getElementById('downloadBtn');
const progressWrap = document.getElementById('progressWrap');
const progressFill = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');
const resultLink = document.getElementById('resultLink');
const historyList = document.getElementById('historyList');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

let currentInfo = null;
let currentUrl = null;

function showError(message) {
  errorMsg.textContent = message;
  errorMsg.classList.remove('hidden');
}

function clearError() {
  errorMsg.classList.add('hidden');
  errorMsg.textContent = '';
}

function formatDuration(seconds) {
  if (!seconds) return '';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

fetchBtn.addEventListener('click', fetchInfo);
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchInfo();
});

async function fetchInfo() {
  const url = urlInput.value.trim();
  clearError();
  videoCard.classList.add('hidden');
  resultLink.classList.add('hidden');
  progressWrap.classList.add('hidden');

  if (!url) return showError('Please paste a YouTube URL.');

  fetchBtn.disabled = true;
  fetchBtn.textContent = 'Loading...';

  try {
    const res = await fetch('/api/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch video info.');

    currentInfo = data;
    currentUrl = url;
    renderVideoCard(data);
  } catch (err) {
    showError(err.message);
  } finally {
    fetchBtn.disabled = false;
    fetchBtn.textContent = 'Fetch';
  }
}

function renderVideoCard(info) {
  thumbnail.src = info.thumbnail || '';
  videoTitle.textContent = info.title || 'Untitled';
  videoUploader.textContent = [info.uploader, formatDuration(info.duration)].filter(Boolean).join(' · ');

  qualitySelect.innerHTML = '';
  (info.resolutions || []).forEach((h) => {
    const opt = document.createElement('option');
    opt.value = h;
    opt.textContent = `${h}p`;
    qualitySelect.appendChild(opt);
  });
  const audioOpt = document.createElement('option');
  audioOpt.value = 'audio';
  audioOpt.textContent = 'Audio only (MP3)';
  qualitySelect.appendChild(audioOpt);

  videoCard.classList.remove('hidden');
}

downloadBtn.addEventListener('click', startDownload);

function startDownload() {
  if (!currentUrl) return;
  clearError();
  resultLink.classList.add('hidden');
  progressWrap.classList.remove('hidden');
  progressFill.style.width = '0%';
  progressLabel.textContent = '0%';
  downloadBtn.disabled = true;

  const selected = qualitySelect.value;
  const mode = selected === 'audio' ? 'audio' : 'video';
  const height = selected === 'audio' ? null : Number(selected);

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);

  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ url: currentUrl, mode, height, title: currentInfo && currentInfo.title }));
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'progress') {
      progressFill.style.width = `${msg.percent}%`;
      progressLabel.textContent = `${Math.round(msg.percent)}%`;
    } else if (msg.type === 'done') {
      progressFill.style.width = '100%';
      progressLabel.textContent = '100%';
      resultLink.href = msg.fileUrl;
      resultLink.download = msg.filename;
      resultLink.classList.remove('hidden');
      downloadBtn.disabled = false;
      addToHistory({
        title: currentInfo.title,
        quality: mode === 'audio' ? 'MP3' : `${height}p`,
        fileUrl: msg.fileUrl,
        filename: msg.filename,
        timestamp: Date.now(),
      });
      ws.close();
    } else if (msg.type === 'error') {
      showError(msg.message);
      downloadBtn.disabled = false;
      progressWrap.classList.add('hidden');
      ws.close();
    }
  });

  ws.addEventListener('error', () => {
    showError('Connection error during download.');
    downloadBtn.disabled = false;
  });
}

const HISTORY_KEY = 'ytdl_history';

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
}

function addToHistory(entry) {
  const history = getHistory();
  history.unshift(entry);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 50)));
  renderHistory();
}

function renderHistory() {
  const history = getHistory();
  historyList.innerHTML = '';
  if (history.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No downloads yet.';
    historyList.appendChild(li);
    return;
  }
  history.forEach((item) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.className = 'title';
    span.textContent = `${item.title} (${item.quality})`;
    const a = document.createElement('a');
    a.href = item.fileUrl;
    a.download = item.filename;
    a.textContent = 'Download';
    li.appendChild(span);
    li.appendChild(a);
    historyList.appendChild(li);
  });
}

clearHistoryBtn.addEventListener('click', () => {
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
});

renderHistory();

// --- PWA: service worker + install prompt ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const installBtn = document.getElementById('installBtn');
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  installBtn.classList.remove('hidden');
});

installBtn.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  installBtn.disabled = true;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  installBtn.classList.add('hidden');
  installBtn.disabled = false;
});

window.addEventListener('appinstalled', () => {
  installBtn.classList.add('hidden');
  deferredInstallPrompt = null;
});
