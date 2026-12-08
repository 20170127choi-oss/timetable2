const $ = (s, r = document) => r.querySelector(s);
const MAX_PDF = 12 * 1024 * 1024;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  } catch {
    throw new Error('인터넷 연결을 확인해 주세요');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || '문제가 생겼어요');
    err.status = res.status;
    throw err;
  }
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

const fmtTime = (t) => (t ? t.slice(0, 5) : '');
const WD = ['일', '월', '화', '수', '목', '금', '토'];
function fmtDate(d) {
  const dt = new Date(d + 'T00:00:00');
  return { md: `${dt.getMonth() + 1}/${dt.getDate()}`, wd: WD[dt.getDay()] };
}

/* 시트(다이얼로그) */
function openSheet(html) {
  const dlg = $('#sheet');
  $('#sheetBody').innerHTML = html;
  if (!dlg.open) dlg.showModal();
  return $('#sheetBody');
}
function closeSheet() {
  const dlg = $('#sheet');
  if (dlg.open) dlg.close();
}
document.addEventListener('click', (e) => {
  const dlg = $('#sheet');
  if (!dlg || !dlg.open) return;
  if (e.target === dlg || e.target.closest('[data-close]')) closeSheet();
});

async function openPdf(id) {
  const w = window.open('', '_blank');
  try {
    const { url } = await api(`/presentations/${id}/file`);
    if (w) w.location = url; else location.href = url;
  } catch (e) {
    if (w) w.close();
    toast(e.message);
  }
}

/* PDF 업로드: 서버를 거치지 않고 Supabase 서명 URL로 직접 올린 뒤 분석 요청 */
async function uploadPdf(id, file, token) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error('PDF 파일만 올릴 수 있어요');
  if (file.size > MAX_PDF) throw new Error('파일이 너무 커요. 12MB 이하로 줄여 주세요');
  const u = await api(`/presentations/${id}/upload-url`, { method: 'POST', token });
  const fd = new FormData();
  fd.append('cacheControl', '3600');
  fd.append('', file);
  const r = await fetch(u.signedUrl, { method: 'PUT', headers: { 'x-upsert': 'false' }, body: fd });
  if (!r.ok) throw new Error('파일 업로드에 실패했어요. 다시 시도해 주세요');
  return api(`/presentations/${id}/analyze`, { method: 'POST', token, body: { path: u.path, file_name: file.name } });
}

const LOADING = '<div class="loading"><span class="spin"></span>PDF를 읽고 AI가 분석 중입니다... (최대 1분)</div>';

function renderFeedback(fb) {
  if (!fb) return '';
  const chk = (ok, label, detail) =>
    `<div class="chk ${ok ? 'ok' : 'warn'}"><span>${ok ? '✅' : '⚠️'}</span><div><b>${esc(label)}</b><small>${esc(detail)}</small></div></div>`;
  const sc = fb.slide_count || {};
  return `<div class="fb"><h4>🤖 AI 발표 피드백</h4><div class="body">
    ${chk(fb.title_check.present, fb.title_check.present ? '제목이 있어요' : '제목이 보이지 않아요', fb.title_check.detected || '첫 슬라이드에 발표 제목을 넣어 보세요')}
    ${chk(fb.name_check.present, fb.name_check.present ? '이름이 있어요' : '이름이 보이지 않아요', fb.name_check.detected || '첫 슬라이드에 발표자 이름을 넣어 보세요')}
    ${chk(fb.readability.level === '상', `가독성: ${fb.readability.level}`, fb.readability.reason)}
    ${chk(!sc.exceeds_limit, `슬라이드 ${sc.count}장`, sc.exceeds_limit ? `${sc.limit}장을 넘었어요. 줄여 보세요` : `${sc.limit}장 이내예요`)}
    <h4>발표 조언</h4><ol>${fb.advice.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>
    <p class="sum">${esc(fb.summary)}</p></div></div>`;
}
