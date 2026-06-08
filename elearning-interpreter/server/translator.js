const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const TRANSLATOR = process.env.TRANSLATOR || 'gemini';

let geminiClient = null;
let geminiModel = null;
let geminiSummarizer = null;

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

function getGeminiSummarizer() {
  if (!geminiSummarizer) {
    if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not set');
    const client = geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    geminiSummarizer = client.getGenerativeModel({
      model: process.env.GEMINI_MODEL || 'gemini-1.5-pro',
      systemInstruction:
        'You are an expert technical educator and note-taker specializing in IT and enterprise software (ServiceNow, ITSM, ITIL). ' +
        'Analyze lecture transcripts and produce comprehensive Korean study notes. ' +
        'Always respond in Korean. Use clear markdown formatting.',
    });
  }
  return geminiSummarizer;
}

async function translateToKorean(text) {
  if (!text || text.trim() === '') return '';
  if (TRANSLATOR === 'deepl')  return translateDeepL(text);
  if (TRANSLATOR === 'google') return translateGoogle(text);
  if (TRANSLATOR === 'gemini') return translateGemini(text);
  throw new Error(`Unknown translator: ${TRANSLATOR}`);
}

async function summarizeLecture(transcripts, courseTitle) {
  const model = getGeminiSummarizer();

  const fullText = transcripts
    .map((t, i) => `[${i + 1}] ${t.original}`)
    .join('\n');

  const prompt = `다음은 "${courseTitle || '이러닝 강의'}" 강의의 전체 영어 스크립트입니다.

---
${fullText}
---

당신은 시니어 IT 엔지니어입니다. 이 강의의 내용을 빠짐없이 엔지니어 관점에서 정리하세요.
**절대 내용을 줄이거나 생략하지 마세요.** 강의에서 언급된 모든 개념, 단계, 설정값, 예외사항, 주의사항을 포함해야 합니다.

아래 형식으로 작성하세요:

# ${courseTitle || '이러닝 강의'} — 엔지니어 기술 노트

## 🗂 강의 구성
(강의 전체 흐름을 챕터/주제별로 목차 형태로 정리)

## 📋 전체 기술 내용 (상세)

### [주제 1 제목]
(해당 주제에서 다룬 모든 내용을 불릿 포인트로 빠짐없이 기술. 설정값, 파라미터, 조건, 예외사항 포함)

### [주제 2 제목]
(동일하게 상세 기술)

... (모든 주제 반복)

## ⚙️ 설정 / 구성 항목 정리
(강의에서 나온 설정값, 파라미터, 필드, 옵션 등을 표로 정리)
| 항목 | 값/옵션 | 설명 |
|------|---------|------|

## 🔧 프로세스 / 워크플로우
(단계별 프로세스가 있다면 번호 순서로 상세 기술)

## ⚠️ 주의사항 / 예외처리
(강의에서 언급된 주의사항, 제약조건, 예외사항 모두 포함)

## 📖 기술 용어 사전
| 영어 용어 | 한국어 | 상세 설명 |
|-----------|--------|----------|
(강의의 모든 기술 용어)

## ✅ 엔지니어 체크리스트
- [ ] (실무에서 확인/적용해야 할 항목들)`;

  const result = await model.generateContent(prompt);
  return result.response.text().trim();
}

async function translateDeepL(text) {
  const key = process.env.DEEPL_API_KEY;
  if (!key) throw new Error('DEEPL_API_KEY not set');

  const baseUrl = key.endsWith(':fx')
    ? 'https://api-free.deepl.com'
    : 'https://api.deepl.com';

  const res = await axios.post(
    `${baseUrl}/v2/translate`,
    new URLSearchParams({ auth_key: key, text, source_lang: 'EN', target_lang: 'KO' }),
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

module.exports = { translateToKorean, summarizeLecture };
