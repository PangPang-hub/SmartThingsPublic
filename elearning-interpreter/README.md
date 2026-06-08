# E-Learning 한국어 통역기

영어 이러닝 강의(ServiceNow 등)를 실시간으로 한국어 음성 통역해주는 Chrome 확장 프로그램 + 백엔드 서버입니다.

## 전체 흐름

```
[강의 오디오] → [Chrome 탭 캡처] → [WebSocket] → [Deepgram STT]
    → [DeepL/Google 번역] → [WebSocket] → [Web Speech TTS 한국어 출력]
                                        → [화면 자막 오버레이]
```

## 시작하기

### 1. 백엔드 서버 실행

```bash
cd server
cp .env.example .env
# .env 파일에 API 키 입력
npm install
npm start
```

### 2. Chrome Extension 설치

1. Chrome 주소창에 `chrome://extensions` 입력
2. 우측 상단 **개발자 모드** 켜기
3. **압축 해제된 확장 프로그램 로드** 클릭
4. `extension/` 폴더 선택

### 3. 사용법

1. ServiceNow 강의 페이지 열기
2. Chrome 툴바의 확장 프로그램 아이콘 클릭
3. Google 로그인
4. 원본 음량(영어) 조절 (기본 5% - 거의 안 들림)
5. **통역 시작** 클릭
6. 화면 우측 하단에 한국어 자막 + 음성 출력

---

## API 키 발급

### Deepgram (STT)
- https://deepgram.com 에서 무료 가입
- 무료 크레딧: $200 (약 40시간 분량)
- API Keys 메뉴에서 키 발급

### DeepL (번역, 권장)
- https://www.deepl.com/pro-api
- 무료: 월 500,000자
- API Key 발급 후 `.env`의 `DEEPL_API_KEY`에 입력
- 무료 키는 `:fx`로 끝남

### Google Translate (대안)
- Google Cloud Console에서 Translation API 활성화
- API 키 발급

---

## 설정

`server/.env`:

| 변수 | 설명 |
|------|------|
| `DEEPGRAM_API_KEY` | Deepgram STT 키 |
| `DEEPL_API_KEY` | DeepL 번역 키 |
| `TRANSLATOR` | `deepl` 또는 `google` |
| `ALLOWED_EMAILS` | 허용할 이메일 (쉼표 구분, 비워두면 전체 허용) |
| `PORT` | 서버 포트 (기본 3000) |

`extension/manifest.json`:
- `oauth2.client_id`: Google Cloud Console OAuth 클라이언트 ID 입력

---

## 기능

- 영어 강의 실시간 한국어 음성 통역
- 한/영 자막 동시 표시
- 원본 영어 음량 조절 (거의 음소거)
- Google OAuth 인증
- 이메일 화이트리스트 접근 제어
- 자막 자동 스크롤

## 성능 특성

- STT 지연: ~0.5-1초 (Deepgram 스트리밍)
- 번역 지연: ~0.2-0.5초
- 총 통역 지연: **약 1-2초**
