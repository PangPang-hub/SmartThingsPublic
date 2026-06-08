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

function setStatus(active, hasSession) {
  isActive = active;
  const badge = $('status-badge');
  $('status-text').textContent = active ? '통역 중' : '대기 중';
  badge.classList.toggle('inactive', !active);
  $('btn-start').style.display   = active ? 'none'  : 'block';
  $('btn-stop').style.display    = active ? 'block' : 'none';
  // Show summary button when session exists (during or after interpretation)
  $('btn-summary').style.display = (active || hasSession) ? 'block' : 'none';
}

function showError(msg) {
  const el = $('error-msg');
  el.textContent = msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 4000);
}

async function checkStatus() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  setStatus(res.isActive, !!res.sessionId);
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
    setStatus(true, true);
    window.close(); // close popup, overlay is on the page
  } catch (e) {
    showError(e.message);
    $('btn-start').disabled = false;
  }
});

// Stop
$('btn-stop').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_INTERPRET' });
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  setStatus(false, !!res.sessionId);
});

// Summary & PDF
$('btn-summary').addEventListener('click', async () => {
  const btn = $('btn-summary');
  btn.disabled = true;
  btn.textContent = '⏳ Gemini 분석 중 (수분 소요)...';
  try {
    const courseTitle = $('course-title').value.trim();
    const res = await chrome.runtime.sendMessage({ type: 'REQUEST_SUMMARY', courseTitle });
    if (res.error) throw new Error(res.error);

    // Open summary in new tab as printable HTML
    const html = buildSummaryHtml(res.summary, res.courseTitle);
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    chrome.tabs.create({ url });
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '📄 기술 노트 생성 & PDF 저장';
  }
});

function buildSummaryHtml(markdown, title) {
  // Simple markdown → HTML conversion for the summary page
  const html = markdown
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- \[ \] (.+)$/gm, '<li class="check">☐ $1</li>')
    .replace(/^- \[x\] (.+)$/gm, '<li class="check">☑ $1</li>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/^\|(.+)\|$/gm, (row) => {
      const cells = row.split('|').filter(Boolean);
      const isHeader = markdown.split('\n').some(l => /^\|[-: |]+\|$/.test(l));
      return '<tr>' + cells.map(c => `<td>${c.trim()}</td>`).join('') + '</tr>';
    })
    .replace(/(<tr>.*<\/tr>)/gs, '<table>$1</table>')
    .replace(/\n{2,}/g, '</p><p>')
    .replace(/\n/g, '<br>');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<title>${title || '강의 노트'}</title>
<style>
  @media print {
    .no-print { display: none; }
    body { margin: 0; }
  }
  body { font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 860px; margin: 40px auto; padding: 0 24px; color: #1a202c; line-height: 1.8; }
  .no-print { text-align: right; margin-bottom: 16px; }
  .no-print button { background: #2b6cb0; color: #fff; border: none; padding: 10px 20px; border-radius: 8px; font-size: 14px; cursor: pointer; }
  h1 { font-size: 24px; color: #1a365d; border-bottom: 3px solid #2b6cb0; padding-bottom: 10px; margin-top: 32px; }
  h2 { font-size: 18px; color: #2c5282; margin-top: 28px; padding: 6px 12px; background: #ebf8ff; border-left: 4px solid #2b6cb0; border-radius: 0 4px 4px 0; }
  h3 { font-size: 15px; color: #2d3748; margin-top: 20px; }
  p { margin: 10px 0; }
  li { margin: 6px 0; margin-left: 20px; }
  li.check { list-style: none; margin-left: 0; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  td, th { border: 1px solid #cbd5e0; padding: 8px 12px; text-align: left; font-size: 13px; }
  tr:first-child td { background: #2b6cb0; color: #fff; font-weight: 600; }
  tr:nth-child(even) td { background: #f7fafc; }
  strong { color: #2c5282; }
  .footer { margin-top: 40px; font-size: 11px; color: #a0aec0; border-top: 1px solid #e2e8f0; padding-top: 12px; }
</style>
</head>
<body>
<div class="no-print">
  <button onclick="window.print()">🖨 PDF로 저장 (Ctrl+P)</button>
</div>
${html}
<div class="footer">생성일: ${new Date().toLocaleString('ko-KR')} · E-Learning 한국어 통역기</div>
</body>
</html>`;
}

init();
