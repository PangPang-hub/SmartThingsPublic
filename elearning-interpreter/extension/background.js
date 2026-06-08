// Service Worker: tab audio capture & WebSocket relay to backend

const SERVER_WS_URL = 'ws://localhost:3000';

let captureState = {
  tabId: null,
  stream: null,
  ws: null,
  audioContext: null,
  processor: null,
  gainNode: null,
  isActive: false,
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
    sendResponse({ isActive: captureState.isActive });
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
  ws.send(JSON.stringify({ type: 'config', targetLang: 'ko', volume: config?.volume ?? 0.1 }));

  // Receive transcription/translation from server → forward to content script
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    chrome.tabs.sendMessage(tabId, { type: 'TRANSLATION_RESULT', ...data });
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

  captureState = { tabId, stream, ws, audioContext, processor, gainNode, isActive: true };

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

  captureState = { tabId: null, stream: null, ws: null, audioContext: null, processor: null, gainNode: null, isActive: false };

  if (tabId) chrome.tabs.sendMessage(tabId, { type: 'INTERPRET_STOPPED' });
}

function convertFloat32ToInt16(float32Array) {
  const int16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}
