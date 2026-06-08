require('dotenv').config();

const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { createClient, LiveTranscriptionEvents } = require('@deepgram/sdk');
const { translateToKorean } = require('./translator');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const ALLOWED_EMAILS = process.env.ALLOWED_EMAILS
  ? process.env.ALLOWED_EMAILS.split(',').map((e) => e.trim().toLowerCase())
  : [];

app.use(express.json());

// Health check
app.get('/health', (_req, res) => res.json({ ok: true }));

// --- WebSocket handler ---
wss.on('connection', (clientWs, req) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const userEmail = decodeURIComponent(url.searchParams.get('user') || '');

  if (ALLOWED_EMAILS.length > 0 && !ALLOWED_EMAILS.includes(userEmail.toLowerCase())) {
    clientWs.close(4003, 'Unauthorized user');
    console.log(`[auth] Rejected: ${userEmail}`);
    return;
  }

  console.log(`[connect] ${userEmail || 'anonymous'}`);

  let deepgramLive = null;
  let targetLang = 'ko';
  let configured = false;

  clientWs.on('message', async (data) => {
    // First message is JSON config
    if (!configured) {
      try {
        const config = JSON.parse(data.toString());
        if (config.type === 'config') {
          targetLang = config.targetLang || 'ko';
          configured = true;
          deepgramLive = createDeepgramSession(clientWs, userEmail);
          console.log(`[config] ${userEmail} — lang: ${targetLang}`);
          return;
        }
      } catch {
        // Not JSON → treat as audio (start with defaults)
        configured = true;
        deepgramLive = createDeepgramSession(clientWs, userEmail);
      }
    }

    // Binary audio data → forward to Deepgram
    if (deepgramLive && Buffer.isBuffer(data)) {
      deepgramLive.send(data);
    }
  });

  clientWs.on('close', () => {
    console.log(`[disconnect] ${userEmail}`);
    deepgramLive?.finish();
  });

  clientWs.on('error', (err) => {
    console.error(`[error] ${userEmail}:`, err.message);
  });
});

function createDeepgramSession(clientWs, userEmail) {
  const deepgram = createClient(process.env.DEEPGRAM_API_KEY);

  const live = deepgram.listen.live({
    model: 'nova-2',
    language: 'en-US',
    smart_format: true,
    interim_results: true,
    utterance_end_ms: 1500,
    vad_events: true,
    encoding: 'linear16',
    sample_rate: 16000,
    channels: 1,
  });

  live.on(LiveTranscriptionEvents.Open, () => {
    console.log(`[deepgram] session opened for ${userEmail}`);
  });

  live.on(LiveTranscriptionEvents.Transcript, async (data) => {
    const alt = data.channel?.alternatives?.[0];
    if (!alt || !alt.transcript) return;

    const original = alt.transcript.trim();
    const isFinal = !data.is_final ? false : true;
    const confidence = alt.confidence ?? 1;

    if (!original) return;

    try {
      const translated = await translateToKorean(original);
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ original, translated, isFinal, confidence }));
      }
    } catch (err) {
      console.error('[translate error]', err.message);
    }
  });

  live.on(LiveTranscriptionEvents.Error, (err) => {
    console.error(`[deepgram error] ${userEmail}:`, err);
  });

  live.on(LiveTranscriptionEvents.Close, () => {
    console.log(`[deepgram] session closed for ${userEmail}`);
  });

  return live;
}

server.listen(PORT, () => {
  console.log(`\nE-Learning Interpreter Server running on port ${PORT}`);
  console.log(`  Translator: ${process.env.TRANSLATOR || 'deepl'}`);
  console.log(`  Deepgram key: ${process.env.DEEPGRAM_API_KEY ? '✓ set' : '✗ missing'}`);
  console.log(`  Access control: ${process.env.ALLOWED_EMAILS ? 'email whitelist' : 'open'}\n`);
});
