const loginView = document.getElementById('loginView');
const dashboardView = document.getElementById('dashboardView');
const loginForm = document.getElementById('loginForm');
const passwordInput = document.getElementById('passwordInput');
const loginError = document.getElementById('loginError');
const logoutBtn = document.getElementById('logoutBtn');

const totalVisitsEl = document.getElementById('totalVisits');
const uniqueVisitorsEl = document.getElementById('uniqueVisitors');
const totalDownloadsEl = document.getElementById('totalDownloads');
const downloadsList = document.getElementById('downloadsList');

function showDashboard(data) {
  loginView.classList.add('hidden');
  dashboardView.classList.remove('hidden');
  logoutBtn.classList.remove('hidden');

  totalVisitsEl.textContent = data.totalVisits;
  uniqueVisitorsEl.textContent = data.uniqueVisitors;
  totalDownloadsEl.textContent = data.downloads.length;

  downloadsList.innerHTML = '';
  if (data.downloads.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No downloads logged yet.';
    downloadsList.appendChild(li);
    return;
  }
  data.downloads.forEach((d) => {
    const li = document.createElement('li');
    const titleSpan = document.createElement('span');
    titleSpan.className = 'dl-title';
    titleSpan.textContent = d.title;
    const metaSpan = document.createElement('span');
    metaSpan.className = 'dl-meta';
    metaSpan.textContent = `${d.quality} · ${new Date(d.timestamp).toLocaleString()}`;
    li.appendChild(titleSpan);
    li.appendChild(metaSpan);
    downloadsList.appendChild(li);
  });
}

function showLogin() {
  dashboardView.classList.add('hidden');
  loginView.classList.remove('hidden');
  logoutBtn.classList.add('hidden');
}

async function loadStats() {
  const res = await fetch('/api/admin/stats');
  if (res.status === 401) {
    showLogin();
    return;
  }
  const data = await res.json();
  showDashboard(data);
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('hidden');
  const password = passwordInput.value;
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    loginError.textContent = data.error || 'Login failed.';
    loginError.classList.remove('hidden');
    return;
  }
  passwordInput.value = '';
  loadStats();
});

logoutBtn.addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  showLogin();
});

loadStats();
