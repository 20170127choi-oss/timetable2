const { MAX_SLIDES } = require('./core');

const SYSTEM = `당신은 중고등학생 발표 자료를 점검하는 친절한 발표 코치입니다.
첨부된 PDF는 학생의 발표 슬라이드입니다. 아래 지시에 따라 점검하고 JSON으로만 답하세요.
비판보다 격려와 구체적인 개선 방법 중심으로, 중고등학생이 읽기 쉬운 존댓말로 쓰세요.
글자가 거의 없는 이미지 위주 PDF라서 가독성을 판단하기 어렵다면 그 사실을 reason에 쓰세요.`;

const FIELD = (props, required) => ({ type: 'OBJECT', properties: props, required });
const SCHEMA = FIELD(
  {
    title_check: FIELD({ present: { type: 'BOOLEAN' }, detected: { type: 'STRING' } }, ['present', 'detected']),
    name_check: FIELD({ present: { type: 'BOOLEAN' }, detected: { type: 'STRING' } }, ['present', 'detected']),
    readability: FIELD(
      { level: { type: 'STRING', enum: ['상', '중', '하'] }, reason: { type: 'STRING' } },
      ['level', 'reason']
    ),
    advice: { type: 'ARRAY', items: { type: 'STRING' } },
    summary: { type: 'STRING' },
  },
  ['title_check', 'name_check', 'readability', 'advice', 'summary']
);

function valid(f) {
  return (
    f &&
    f.title_check && typeof f.title_check.present === 'boolean' &&
    f.name_check && typeof f.name_check.present === 'boolean' &&
    f.readability && ['상', '중', '하'].includes(f.readability.level) &&
    Array.isArray(f.advice) && f.advice.length >= 1 &&
    typeof f.summary === 'string'
  );
}

async function analyzePdf(buf, pageCount, studentName) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY 환경변수가 없습니다');
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const prompt = `이 PDF의 실제 페이지 수는 ${pageCount}장이고, 발표 권장 한도는 ${MAX_SLIDES}장입니다.
다음을 점검하세요.
1) 첫 슬라이드에 발표 제목이 있는지 (title_check, detected에는 찾은 제목)
2) 발표자 이름이 표기되어 있는지 (학생이 입력한 이름: ${studentName}) (name_check, detected에는 찾은 이름)
3) 가독성: 글자 크기, 글 양, 색 대비, 이미지와 글의 균형을 보고 상/중/하로 평가하고 이유를 쓰세요.
4) advice: 발표 조언 3~5개. 잘한 점 1개 이상을 포함하고, 개선 제안은 바로 고칠 수 있게 구체적으로 쓰세요.
   슬라이드가 ${MAX_SLIDES}장을 넘으면 줄이는 방법도 조언하세요. 한 페이지에 슬라이드 여러 장이 들어간 PDF일 수도 있다는 점을 염두에 두세요.
5) summary: 한 줄 총평`;

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{
      parts: [
        { inlineData: { mimeType: 'application/pdf', data: buf.toString('base64') } },
        { text: prompt },
      ],
    }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.4 },
  };

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) }
      );
      if (!r.ok) {
        const t = await r.text();
        throw new Error(`Gemini ${r.status}: ${t.slice(0, 200)}`);
      }
      const data = await r.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const parsed = JSON.parse(text.replace(/^```json|```$/g, '').trim());
      if (!valid(parsed)) throw new Error('AI 응답 형식이 올바르지 않아요');
      // 슬라이드 수는 AI가 아니라 서버가 센 값으로 확정
      parsed.slide_count = { count: pageCount, exceeds_limit: pageCount > MAX_SLIDES, limit: MAX_SLIDES };
      return parsed;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

module.exports = { analyzePdf };
