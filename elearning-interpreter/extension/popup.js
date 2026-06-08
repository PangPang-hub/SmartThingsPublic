const $ = (id) => document.getElementById(id);

let isActive = false;

async function init() {
  const { user } = await chrome.storage.local.get('user');
  if (user) {
    showMainView(user);
    checkStatus();
  } else {
    showLoginView();
  }
}

function showLoginView() {
  $('view-login').style.display = 'block';
  $('view-main').style.display  = 'none';
}

function showMainView(user) {
  $('view-login').style.display = 'none';
  $('view-main').style.display  = 'block';
  $('user-name').textContent    = user.name || user.email;
  $('user-email').textContent   = user.email;
  if (user.picture) $('user-avatar').src = user.picture;
}

function setStatus(active) {
  isActive = active;
  const badge = $('status-badge');
  $('status-text').textContent = active ? '통역 중' : '대기 중';
  badge.classList.toggle('inactive', !active);
  $('btn-start').style.display = active ? 'none'  : 'block';
  $('btn-stop').style.display  = active ? 'block' : 'none';
}

function showError(msg) {
  const el = $('error-msg');
  el.textContent = msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 4000);
}

async function checkStatus() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  setStatus(res.isActive);
}

// Volume slider
$('orig-volume').addEventListener('input', (e) => {
  $('orig-vol-val').textContent = e.target.value + '%';
});

// Login
$('btn-login').addEventListener('click', async () => {
  $('btn-login').disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'LOGIN' });
    if (res.error) throw new Error(res.error);
    showMainView(res.user);
  } catch (e) {
    showError(e.message);
  } finally {
    $('btn-login').disabled = false;
  }
});

// Logout
$('btn-logout').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_INTERPRET' });
  await chrome.runtime.sendMessage({ type: 'LOGOUT' });
  showLoginView();
});

// Start
$('btn-start').addEventListener('click', async () => {
  $('btn-start').disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('활성 탭을 찾을 수 없습니다.');

    const originalVolume = parseInt($('orig-volume').value) / 100;
    const res = await chrome.runtime.sendMessage({
      type: 'START_INTERPRET',
      tabId: tab.id,
      config: { originalVolume },
    });
    if (!res.ok) throw new Error(res.error);
    setStatus(true);
    window.close(); // close popup, overlay is on the page
  } catch (e) {
    showError(e.message);
    $('btn-start').disabled = false;
  }
});

// Stop
$('btn-stop').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_INTERPRET' });
  setStatus(false);
});

init();
