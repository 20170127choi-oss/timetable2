let sessions = [];

async function boot() {
  const { admin } = await api('/admin/me').catch(() => ({ admin: false }));
  $('#login').hidden = admin;
  $('#panel').hidden = !admin;
  if (admin) { refreshSessions(); updatePreview(); }
}

$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('/admin/login', { method: 'POST', body: { password: e.target.password.value } });
    e.target.reset();
    boot();
  } catch (err) { $('#loginErr').textContent = err.message; }
};
$('#logoutBtn').onclick = async () => { await api('/admin/logout', { method: 'POST' }); boot(); };

document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
  $('#tab-dates').hidden = b.dataset.tab !== 'dates';
  $('#tab-status').hidden = b.dataset.tab !== 'status';
  if (b.dataset.tab === 'status') loadStatus();
}));

/* 날짜 만들기 */
const pad = (n) => String(n).padStart(2, '0');
const toHM = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
function buildSlots(f) {
  const [h, m] = f.start.value.split(':').map(Number);
  const n = +f.count.value, len = +f.minutes.value, gap = +f.gap.value;
  return Array.from({ length: n }, (_, i) => {
    const s = h * 60 + m + i * (len + gap);
    return { period: i + 1, start_time: toHM(s), end_time: toHM(s + len) };
  });
}
function updatePreview() {
  const f = $('#sessionForm');
  try {
    const sl = buildSlots(f);
    $('#preview').textContent = `${sl[0].start_time} 시작, ${sl.length}교시, 마지막 ${sl[sl.length - 1].end_time} 종료`;
  } catch { $('#preview').textContent = ''; }
}
$('#sessionForm').oninput = updatePreview;
$('#sessionForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#sessionErr').textContent = '';
  try {
    await api('/admin/sessions', { method: 'POST', body: { title: f.title.value, date: f.date.value, slots: buildSlots(f) } });
    toast('날짜를 만들었어요');
    f.title.value = '';
    refreshSessions();
  } catch (err) { $('#sessionErr').textContent = err.message; }
};

async function refreshSessions() {
  sessions = (await api('/sessions')).sessions;
  $('#sessionList').innerHTML = sessions.length ? sessions.map((s) => {
    const d = fmtDate(s.date);
    return `<div class="item"><div class="t"><b>${esc(s.title)}</b><span>${s.date} (${d.wd})</span></div>
      <div class="acts"><button class="ghost" data-edit="${esc(s.id)}">이름 수정</button><button class="danger" data-del="${esc(s.id)}">삭제</button></div></div>`;
  }).join('') : '<p class="empty">아직 만든 날짜가 없어요.</p>';
  $('#sessionList').querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!confirm('이 날짜와 등록된 발표, PDF를 모두 삭제할까요?')) return;
    try { await api('/admin/sessions/' + b.dataset.del, { method: 'DELETE' }); toast('삭제했어요'); refreshSessions(); }
    catch (err) { toast(err.message); }
  }));
  $('#sessionList').querySelectorAll('[data-edit]').forEach((b) => (b.onclick = async () => {
    const s = sessions.find((x) => x.id === b.dataset.edit);
    const title = prompt('새 제목', s.title);
    if (!title) return;
    try { await api('/admin/sessions/' + s.id, { method: 'PATCH', body: { title } }); refreshSessions(); }
    catch (err) { toast(err.message); }
  }));
}

$('#wipeForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await api('/admin/wipe', { method: 'POST', body: { confirm: e.target.confirm.value } });
    toast(`날짜 ${r.deleted}개를 삭제했어요`);
    e.target.reset();
    refreshSessions();
  } catch (err) { toast(err.message); }
};

/* 발표 현황 */
const FB_LABEL = { none: '피드백 없음', analyzing: '분석 중', done: '피드백 완료', failed: '분석 실패' };
async function loadStatus() {
  const box = $('#statusList');
  box.innerHTML = '<p class="empty">불러오는 중...</p>';
  try {
    const { presentations } = await api('/admin/presentations');
    presentations.sort((a, b) => (a.slot.session.date + a.slot.period).localeCompare(b.slot.session.date + b.slot.period, 'en', { numeric: true }));
    if (!presentations.length) { box.innerHTML = '<p class="empty">아직 등록된 발표가 없어요.</p>'; return; }
    let last = '';
    box.innerHTML = presentations.map((p) => {
      const g = `${p.slot.session.date} ${p.slot.session.title}`;
      const head = g !== last ? `<h4 class="group-h">${esc(g)}</h4>` : '';
      last = g;
      return `${head}<div class="item"><div class="t"><b>${p.slot.period}교시 · ${esc(p.topic)}</b>
        <span>${esc(p.student_name)} · ${p.has_file ? '📄 ' + FB_LABEL[p.feedback_status] : '자료 미제출'}</span></div>
        <div class="acts"><button class="ghost" data-open="${esc(p.id)}">열기</button></div></div>`;
    }).join('');
    box.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openAdminDetail(presentations.find((x) => x.id === b.dataset.open))));
  } catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

async function openAdminDetail(p) {
  const body = openSheet(`<h3>${esc(p.topic)}</h3><p class="who">👤 ${esc(p.student_name)} · ${p.slot.session.date} ${p.slot.period}교시</p>
    <div class="row" style="justify-content:flex-start;margin-top:0">
      <button class="ghost" id="aPdf" ${p.has_file ? '' : 'disabled'}>📄 PDF 열기</button>
      <button class="ghost" id="aPw">비밀번호 재설정</button>
      <button class="danger" id="aDel">삭제</button>
      <button class="ghost" data-close>닫기</button>
    </div><div id="aFb"></div>`);
  $('#aPdf', body).onclick = () => openPdf(p.id);
  $('#aPw', body).onclick = async () => {
    const pw = prompt('새 비밀번호 (4자 이상)');
    if (!pw) return;
    try { await api('/presentations/' + p.id, { method: 'PATCH', body: { password: pw } }); toast('비밀번호를 바꿨어요'); }
    catch (err) { toast(err.message); }
  };
  $('#aDel', body).onclick = async () => {
    if (!confirm('이 발표와 PDF를 삭제할까요?')) return;
    try { await api('/presentations/' + p.id, { method: 'DELETE' }); closeSheet(); toast('삭제했어요'); loadStatus(); }
    catch (err) { toast(err.message); }
  };
  if (!p.has_file) { $('#aFb', body).innerHTML = '<p class="hint">아직 PDF를 올리지 않았어요.</p>'; return; }
  try {
    const r = await api(`/presentations/${p.id}/feedback`);
    $('#aFb').innerHTML = r.status === 'done' ? renderFeedback(r.feedback)
      : `<p class="hint">${FB_LABEL[r.status] || ''}${r.error ? ' · ' + esc(r.error) : ''}</p>`;
  } catch (err) { $('#aFb').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

boot();
