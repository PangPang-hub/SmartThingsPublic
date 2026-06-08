// Service Worker: tab audio capture & WebSocket relay to backend

const SERVER_WS_URL  = 'ws://localhost:3000';
const SERVER_HTTP_URL = 'http://localhost:3000';

let captureState = {
  tabId: null,
  stream: null,
  ws: null,
  audioContext: null,
  processor: null,
  gainNode: null,
  isActive: false,
  sessionId: null,
  courseTitle: '',
};

// --- Auth ---
async function getAuthToken() {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: true }, (token) => {
      if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
      resolve(token);
    });
  });
}

async function getUserInfo(token) {
  const res = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.json();
}

// --- Message handler from popup / content script ---
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'START_INTERPRET') {
    startInterpretation(msg.tabId, msg.config)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'STOP_INTERPRET') {
    stopInterpretation();
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === 'GET_STATUS') {
    sendResponse({ isActive: captureState.isActive, sessionId: captureState.sessionId });
    return true;
  }
  if (msg.type === 'REQUEST_SUMMARY') {
    requestSummary(msg.courseTitle).then(sendResponse).catch((e) => sendResponse({ error: e.message }));
    return true;
  }
  if (msg.type === 'LOGIN') {
    handleLogin().then(sendResponse).catch((e) => sendResponse({ error: e.message }));
    return true;
  }
  if (msg.type === 'LOGOUT') {
    handleLogout().then(sendResponse);
    return true;
  }
});

async function handleLogin() {
  const token = await getAuthToken();
  const user = await getUserInfo(token);
  await chrome.storage.local.set({ user, token });
  return { user };
}

async function handleLogout() {
  const { token } = await chrome.storage.local.get('token');
  if (token) {
    await new Promise((resolve) =>
      chrome.identity.removeCachedAuthToken({ token }, resolve)
    );
  }
  await chrome.storage.local.remove(['user', 'token']);
  return { ok: true };
}

async function startInterpretation(tabId, config) {
  if (captureState.isActive) stopInterpretation();

  const { user } = await chrome.storage.local.get('user');
  if (!user) throw new Error('로그인이 필요합니다.');

  const stream = await new Promise((resolve, reject) => {
    chrome.tabCapture.capture(
      { audio: true, video: false, audioConstraints: { mandatory: { chromeMediaSource: 'tab' } } },
      (s) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!s) return reject(new Error('탭 오디오 캡처 실패'));
        resolve(s);
      }
    );
  });

  const ws = new WebSocket(`${SERVER_WS_URL}?user=${encodeURIComponent(user.email)}`);

  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('서버 연결 실패. 백엔드 서버를 확인해주세요.'));
    setTimeout(() => reject(new Error('서버 연결 시간 초과')), 5000);
  });

  // Send config
  const courseTitle = config?.courseTitle || document?.title || '';
  ws.send(JSON.stringify({ type: 'config', targetLang: 'ko', volume: config?.volume ?? 0.1, courseTitle }));

  // Receive messages from server → forward to content script
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === 'session') {
      captureState.sessionId = data.sessionId;
    } else {
      chrome.tabs.sendMessage(tabId, { type: 'TRANSLATION_RESULT', ...data });
    }
  };

  ws.onclose = () => {
    if (captureState.isActive) stopInterpretation();
  };

  // Web Audio pipeline: capture → lower original volume → stream PCM to server
  const audioContext = new AudioContext({ sampleRate: 16000 });
  const source = audioContext.createMediaStreamSource(stream);

  // Lower original audio (user hears Korean TTS instead)
  const gainNode = audioContext.createGain();
  gainNode.gain.value = config?.originalVolume ?? 0.05;
  source.connect(gainNode);
  gainNode.connect(audioContext.destination);

  // ScriptProcessor sends PCM chunks to server via WebSocket
  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  source.connect(processor);
  processor.connect(audioContext.destination);

  processor.onaudioprocess = (e) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const pcm = e.inputBuffer.getChannelData(0);
    const int16 = convertFloat32ToInt16(pcm);
    ws.send(int16.buffer);
  };

  captureState = { tabId, stream, ws, audioContext, processor, gainNode, isActive: true, sessionId: null, courseTitle };

  // Notify content script
  chrome.tabs.sendMessage(tabId, { type: 'INTERPRET_STARTED' });
}

function stopInterpretation() {
  const { tabId, stream, ws, audioContext, processor, isActive } = captureState;
  if (!isActive) return;

  processor?.disconnect();
  audioContext?.close();
  stream?.getTracks().forEach((t) => t.stop());
  if (ws?.readyState === WebSocket.OPEN) ws.close();

  captureState = { tabId: null, stream: null, ws: null, audioContext: null, processor: null, gainNode: null, isActive: false, sessionId: null, courseTitle: '' };

  if (tabId) chrome.tabs.sendMessage(tabId, { type: 'INTERPRET_STOPPED' });
}

async function requestSummary(courseTitle) {
  const sessionId = captureState.sessionId;
  if (!sessionId) throw new Error('활성 세션이 없습니다. 통역을 먼저 시작하세요.');

  const title = courseTitle || captureState.courseTitle || '이러닝 강의';
  const res = await fetch(`${SERVER_HTTP_URL}/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, courseTitle: title }),
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || '요약 실패');
  }

  const { summary } = await res.json();
  return { summary, courseTitle: title };
}

function convertFloat32ToInt16(float32Array) {
  const int16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}
