require('dotenv').config();

const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { createClient, LiveTranscriptionEvents } = require('@deepgram/sdk');
const { translateToKorean, summarizeLecture } = require('./translator');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const ALLOWED_EMAILS = process.env.ALLOWED_EMAILS
  ? process.env.ALLOWED_EMAILS.split(',').map((e) => e.trim().toLowerCase())
  : [];

// In-memory transcript store: sessionId → { transcripts[], courseTitle, userEmail }
const sessions = new Map();

app.use(express.json());
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

app.get('/health', (_req, res) => res.json({ ok: true }));

// Return stored transcripts for a session
app.get('/transcripts/:sessionId', (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({ transcripts: session.transcripts, courseTitle: session.courseTitle });
});

// Summarize lecture and return markdown
app.post('/summarize', async (req, res) => {
  const { sessionId, transcripts, courseTitle } = req.body;

  const source = transcripts ||
    (sessionId && sessions.get(sessionId)?.transcripts) || [];

  if (!source.length) return res.status(400).json({ error: 'No transcripts provided' });

  try {
    const summary = await summarizeLecture(source, courseTitle);
    res.json({ summary, courseTitle });
  } catch (err) {
    console.error('[summarize error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// --- WebSocket handler ---
wss.on('connection', (clientWs, req) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const userEmail = decodeURIComponent(url.searchParams.get('user') || '');
  const sessionId = url.searchParams.get('session') || Date.now().toString();

  if (ALLOWED_EMAILS.length > 0 && !ALLOWED_EMAILS.includes(userEmail.toLowerCase())) {
    clientWs.close(4003, 'Unauthorized user');
    console.log(`[auth] Rejected: ${userEmail}`);
    return;
  }

  console.log(`[connect] ${userEmail || 'anonymous'} session=${sessionId}`);

  sessions.set(sessionId, { transcripts: [], courseTitle: '', userEmail });

  // Notify extension of its sessionId so it can request summary later
  clientWs.send(JSON.stringify({ type: 'session', sessionId }));

  let deepgramLive = null;
  let configured = false;

  clientWs.on('message', async (data) => {
    if (!configured) {
      try {
        const config = JSON.parse(data.toString());
        if (config.type === 'config') {
          configured = true;
          if (config.courseTitle) sessions.get(sessionId).courseTitle = config.courseTitle;
          deepgramLive = createDeepgramSession(clientWs, sessionId, userEmail);
          console.log(`[config] ${userEmail} session=${sessionId}`);
          return;
        }
      } catch {
        configured = true;
        deepgramLive = createDeepgramSession(clientWs, sessionId, userEmail);
      }
    }

    if (deepgramLive && Buffer.isBuffer(data)) {
      deepgramLive.send(data);
    }
  });

  clientWs.on('close', () => {
    console.log(`[disconnect] ${userEmail} session=${sessionId}`);
    deepgramLive?.finish();
    // Keep session for 1 hour for summary retrieval
    setTimeout(() => sessions.delete(sessionId), 60 * 60 * 1000);
  });

  clientWs.on('error', (err) => {
    console.error(`[error] ${userEmail}:`, err.message);
  });
});

function createDeepgramSession(clientWs, sessionId, userEmail) {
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
    const isFinal = !!data.is_final;
    const confidence = alt.confidence ?? 1;

    if (!original) return;

    try {
      const translated = await translateToKorean(original);

      // Accumulate only final transcripts for summary
      if (isFinal && sessions.has(sessionId)) {
        sessions.get(sessionId).transcripts.push({ original, translated });
      }

      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ type: 'transcript', original, translated, isFinal, confidence }));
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
  console.log(`  Translator: ${process.env.TRANSLATOR || 'gemini'}`);
  console.log(`  Deepgram key: ${process.env.DEEPGRAM_API_KEY ? '✓ set' : '✗ missing'}`);
  console.log(`  Access control: ${process.env.ALLOWED_EMAILS ? 'email whitelist' : 'open'}\n`);
});
