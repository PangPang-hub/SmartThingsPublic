// Content script: subtitle overlay + Korean TTS output

(function () {
  if (window.__interpreterInjected) return;
  window.__interpreterInjected = true;

  let ttsQueue = [];
  let isSpeaking = false;
  let subtitleEl = null;
  let wrapperEl = null;
  let autoScroll = true;

  // --- Overlay UI ---
  function createOverlay() {
    if (wrapperEl) return;

    wrapperEl = document.createElement('div');
    wrapperEl.id = '__interpreter-wrapper';
    wrapperEl.innerHTML = `
      <div id="__interpreter-header">
        <span>🎧 한국어 통역 중</span>
        <div style="display:flex;gap:8px;align-items:center;">
          <label style="font-size:11px;cursor:pointer;">
            <input type="checkbox" id="__interp-autoscroll" checked> 자동스크롤
          </label>
          <button id="__interpreter-close">✕</button>
        </div>
      </div>
      <div id="__interpreter-subtitles"></div>
      <div id="__interpreter-status">연결 중...</div>
    `;
    document.body.appendChild(wrapperEl);

    subtitleEl = document.getElementById('__interpreter-subtitles');

    document.getElementById('__interpreter-close').onclick = () => {
      chrome.runtime.sendMessage({ type: 'STOP_INTERPRET' });
    };

    document.getElementById('__interp-autoscroll').onchange = (e) => {
      autoScroll = e.target.checked;
    };
  }

  function removeOverlay() {
    if (wrapperEl) { wrapperEl.remove(); wrapperEl = null; subtitleEl = null; }
    ttsQueue = [];
    isSpeaking = false;
    window.speechSynthesis.cancel();
  }

  function setStatus(text) {
    const el = document.getElementById('__interpreter-status');
    if (el) el.textContent = text;
  }

  function addSubtitle(original, translated, isFinal) {
    if (!subtitleEl) return;

    // Update existing interim line or add new final line
    const existing = subtitleEl.querySelector('.interim');
    if (existing && !isFinal) {
      existing.querySelector('.ko').textContent = translated;
      existing.querySelector('.en').textContent = original;
    } else {
      if (existing) existing.classList.remove('interim');

      const line = document.createElement('div');
      line.className = `subtitle-line ${isFinal ? 'final' : 'interim'}`;
      line.innerHTML = `
        <div class="ko">${escapeHtml(translated)}</div>
        <div class="en">${escapeHtml(original)}</div>
      `;
      subtitleEl.appendChild(line);

      // Keep only last 50 lines
      const lines = subtitleEl.querySelectorAll('.final');
      if (lines.length > 50) lines[0].remove();
    }

    if (autoScroll) subtitleEl.scrollTop = subtitleEl.scrollHeight;
  }

  // --- Korean TTS ---
  function enqueueTTS(text) {
    if (!text || text.trim() === '') return;
    ttsQueue.push(text);
    if (!isSpeaking) processTTSQueue();
  }

  function processTTSQueue() {
    if (ttsQueue.length === 0) { isSpeaking = false; return; }
    isSpeaking = true;
    const text = ttsQueue.shift();

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'ko-KR';
    utter.rate = 1.1;
    utter.pitch = 1.0;
    utter.volume = 1.0;

    // Prefer a Korean voice if available
    const voices = window.speechSynthesis.getVoices();
    const koVoice = voices.find((v) => v.lang.startsWith('ko'));
    if (koVoice) utter.voice = koVoice;

    utter.onend = () => processTTSQueue();
    utter.onerror = () => processTTSQueue();

    window.speechSynthesis.speak(utter);
  }

  // Load voices asynchronously
  if (window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = () => {};
  }

  // --- Message listener ---
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'INTERPRET_STARTED') {
      createOverlay();
      setStatus('통역 시작됨');
    }

    if (msg.type === 'INTERPRET_STOPPED') {
      removeOverlay();
    }

    if (msg.type === 'TRANSLATION_RESULT') {
      const { original, translated, isFinal, confidence } = msg;
      if (!translated) return;

      addSubtitle(original || '', translated, isFinal);
      setStatus(`신뢰도: ${Math.round((confidence || 1) * 100)}%`);

      // Only speak final transcriptions to avoid choppy TTS
      if (isFinal) enqueueTTS(translated);
    }
  });

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
})();
