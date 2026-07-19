const adminBody = document.getElementById('adminBody');
const loginForm = document.getElementById('loginForm');
const passwordInput = document.getElementById('passwordInput');
const togglePassword = document.getElementById('togglePassword');
const loginError = document.getElementById('loginError');
const loginSubmit = document.getElementById('loginSubmit');
const logoutBtn = document.getElementById('logoutBtn');
const refreshBtn = document.getElementById('refreshBtn');
const lastUpdatedEl = document.getElementById('lastUpdated');
const searchInput = document.getElementById('searchInput');

const totalVisitsEl = document.getElementById('totalVisits');
const uniqueVisitorsEl = document.getElementById('uniqueVisitors');
const totalDownloadsEl = document.getElementById('totalDownloads');
const downloadsBody = document.getElementById('downloadsBody');
const downloadsEmpty = document.getElementById('downloadsEmpty');

let currentDownloads = [];

function relativeTime(timestamp) {
  const diffMs = Date.now() - timestamp;
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function renderDownloads(list) {
  downloadsBody.innerHTML = '';
  if (list.length === 0) {
    downloadsEmpty.classList.remove('hidden');
    return;
  }
  downloadsEmpty.classList.add('hidden');
  list.forEach((d) => {
    const tr = document.createElement('tr');

    const titleTd = document.createElement('td');
    titleTd.className = 'dl-title';
    titleTd.textContent = d.title;
    titleTd.title = d.title;

    const typeTd = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${d.mode}`;
    badge.textContent = d.mode === 'audio' ? 'Audio' : 'Video';
    typeTd.appendChild(badge);

    const qualityTd = document.createElement('td');
    qualityTd.textContent = d.quality;

    const timeTd = document.createElement('td');
    timeTd.className = 'dl-time';
    timeTd.textContent = relativeTime(d.timestamp);
    timeTd.title = new Date(d.timestamp).toLocaleString();

    tr.appendChild(titleTd);
    tr.appendChild(typeTd);
    tr.appendChild(qualityTd);
    tr.appendChild(timeTd);
    downloadsBody.appendChild(tr);
  });
}

function applyFilter() {
  const q = searchInput.value.trim().toLowerCase();
  const filtered = q ? currentDownloads.filter((d) => d.title.toLowerCase().includes(q)) : currentDownloads;
  renderDownloads(filtered);
}

function showDashboard(data) {
  adminBody.classList.remove('login-mode');

  totalVisitsEl.textContent = data.totalVisits;
  uniqueVisitorsEl.textContent = data.uniqueVisitors;
  totalDownloadsEl.textContent = data.downloads.length;

  currentDownloads = data.downloads;
  applyFilter();

  lastUpdatedEl.textContent = `Updated ${new Date().toLocaleTimeString()}`;
}

function showLogin() {
  adminBody.classList.add('login-mode');
}

async function loadStats({ spin } = {}) {
  if (spin) refreshBtn.classList.add('spinning');
  try {
    const res = await fetch('/api/admin/stats');
    if (res.status === 401) {
      showLogin();
      return;
    }
    const data = await res.json();
    showDashboard(data);
  } finally {
    if (spin) setTimeout(() => refreshBtn.classList.remove('spinning'), 400);
  }
}

togglePassword.addEventListener('click', () => {
  const isPassword = passwordInput.type === 'password';
  passwordInput.type = isPassword ? 'text' : 'password';
  togglePassword.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('hidden');
  loginSubmit.disabled = true;
  loginSubmit.textContent = 'Signing in...';

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: passwordInput.value }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      loginError.textContent = data.error || 'Login failed.';
      loginError.classList.remove('hidden');
      return;
    }
    passwordInput.value = '';
    await loadStats();
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = 'Sign in';
  }
});

logoutBtn.addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  showLogin();
});

refreshBtn.addEventListener('click', () => loadStats({ spin: true }));
searchInput.addEventListener('input', applyFilter);

loadStats();
