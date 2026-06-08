const axios = require('axios');

const TRANSLATOR = process.env.TRANSLATOR || 'deepl';

async function translateToKorean(text) {
  if (!text || text.trim() === '') return '';

  if (TRANSLATOR === 'deepl') return translateDeepL(text);
  if (TRANSLATOR === 'google') return translateGoogle(text);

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

module.exports = { translateToKorean };
