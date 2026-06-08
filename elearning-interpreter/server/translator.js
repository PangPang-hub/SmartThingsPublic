const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const TRANSLATOR = process.env.TRANSLATOR || 'deepl';

// Gemini client (lazy init)
let geminiClient = null;
let geminiModel = null;

function getGeminiModel() {
  if (!geminiModel) {
    if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not set');
    geminiClient = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    geminiModel = geminiClient.getGenerativeModel({
      model: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      systemInstruction:
        'You are a professional simultaneous interpreter specializing in IT and enterprise software (ServiceNow, ITSM, ITIL). ' +
        'Translate the given English text into natural Korean. ' +
        'Keep IT terms like Incident, Change Request, CMDB, SLA, CI, Assignment Group in English or use the standard Korean IT term. ' +
        'Output ONLY the Korean translation — no explanations, no extra text.',
    });
  }
  return geminiModel;
}

async function translateToKorean(text) {
  if (!text || text.trim() === '') return '';

  if (TRANSLATOR === 'deepl')  return translateDeepL(text);
  if (TRANSLATOR === 'google') return translateGoogle(text);
  if (TRANSLATOR === 'gemini') return translateGemini(text);

  throw new Error(`Unknown translator: ${TRANSLATOR}`);
}

async function translateDeepL(text) {
  const key = process.env.DEEPL_API_KEY;
  if (!key) throw new Error('DEEPL_API_KEY not set');

  // DeepL free API uses api-free.deepl.com; paid uses api.deepl.com
  const baseUrl = key.endsWith(':fx')
    ? 'https://api-free.deepl.com'
    : 'https://api.deepl.com';

  const res = await axios.post(
    `${baseUrl}/v2/translate`,
    new URLSearchParams({
      auth_key: key,
      text,
      source_lang: 'EN',
      target_lang: 'KO',
    }),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );

  return res.data.translations[0].text;
}

async function translateGoogle(text) {
  const key = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!key) throw new Error('GOOGLE_TRANSLATE_API_KEY not set');

  const res = await axios.post(
    `https://translation.googleapis.com/language/translate/v2?key=${key}`,
    { q: text, source: 'en', target: 'ko', format: 'text' }
  );

  return res.data.data.translations[0].translatedText;
}

async function translateGemini(text) {
  const model = getGeminiModel();
  const result = await model.generateContent(text);
  return result.response.text().trim();
}

module.exports = { translateToKorean };
