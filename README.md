# 발표 시간표 (발표 등록 · AI 피드백)

학생이 날짜별 시간표에 발표를 등록하고 PDF를 올리면, Gemini가 제목·이름·가독성·슬라이드 수를 점검하고 발표 조언을 해주는 웹앱입니다.
GitHub + Vercel + Supabase + Google Gemini API로 동작합니다.

## 폴더 구조
```
public/            학생 화면(index.html), 교사 화면(admin.html), CSS, JS
api/[...path].js   모든 API (Vercel 함수 1개)
lib/               공통 모듈(core.js), Gemini 호출(gemini.js)
supabase/schema.sql  DB 테이블, RLS, 파일 저장소 버킷
```

## 배포 순서

### 1. Supabase
1. [supabase.com](https://supabase.com)에서 새 프로젝트를 만듭니다.
2. **SQL Editor**에 `supabase/schema.sql` 내용을 붙여넣고 Run 합니다. (테이블, RLS, `presentations` 비공개 버킷이 만들어집니다)
3. **Project Settings > API**에서 `Project URL`과 `service_role` 키를 복사해 둡니다. service_role 키는 절대 공개하지 마세요.

### 2. Gemini API 키
[Google AI Studio](https://aistudio.google.com/apikey)에서 API 키를 발급받고, 사용할 모델 이름(예: `gemini-2.5-flash`)을 확인합니다.

### 3. GitHub
이 폴더를 새 GitHub 저장소에 올립니다. (`.env`는 `.gitignore`에 들어 있어 올라가지 않습니다)

### 4. Vercel
1. Vercel에서 **Add New > Project**로 GitHub 저장소를 가져옵니다. Framework Preset은 **Other** 그대로 둡니다.
2. **Environment Variables**에 `.env.example`의 변수를 모두 등록합니다.
3. Deploy 합니다.

### 5. 사용
- 학생에게 `https://(배포주소)/` 링크를 공유합니다.
- 교사는 `https://(배포주소)/admin`에서 관리자 비밀번호로 로그인해 날짜를 만듭니다.

## 로컬 테스트 (선택)
```
npm i -g vercel
npm install
cp .env.example .env.local   # 값 채우기
vercel dev
```

## 동작 규칙
- 학생 비밀번호는 bcrypt 해시로 저장합니다. 5번 틀리면 해당 발표는 10분간 잠깁니다.
- PDF는 서버를 거치지 않고 Supabase 서명 URL로 직접 업로드합니다(Vercel 4.5MB 본문 제한 회피). 최대 12MB.
- PDF를 다시 올리면 이전 파일과 피드백이 삭제되고 새로 분석합니다. 슬라이드 수는 서버가 PDF 페이지 수를 직접 셉니다.
- AI 피드백은 **등록자(비밀번호 확인 후)와 교사만** 볼 수 있습니다. PDF 자체는 누구나 열 수 있습니다.
- 슬라이드 한도(`MAX_SLIDES`, 기본 5)를 **넘으면 경고**합니다. "5장 이상이어야 한다"로 바꾸려면 `lib/gemini.js`의 `exceeds_limit` 계산과 `public/common.js`의 슬라이드 항목 문구를 수정하세요.

## 문제 해결
- 분석이 "실패"로 나오면: Vercel 로그에서 `analyze failed` 오류를 확인하세요. 대개 `GEMINI_MODEL` 이름 오류이거나 API 키 문제입니다.
- PDF 업로드가 실패하면: Supabase Storage에 `presentations` 버킷이 있는지 확인하세요(schema.sql이 만들어 줍니다).
