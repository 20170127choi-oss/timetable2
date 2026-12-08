let sessions = [], cur = null, slotsData = [];
const tok = (id) => sessionStorage.getItem('tok_' + id);
const setTok = (id, t) => sessionStorage.setItem('tok_' + id, t);
const clearTok = (id) => sessionStorage.removeItem('tok_' + id);

async function init() {
  try {
    sessions = (await api('/sessions')).sessions;
  } catch (e) {
    $('#slots').innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    return;
  }
  if (!sessions.length) {
    $('#slots').innerHTML = '<p class="empty">아직 발표 날짜가 없어요. 선생님이 날짜를 만들면 여기에 나타나요.</p>';
    return;
  }
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  cur = sessions.find((s) => s.date >= today) || sessions[sessions.length - 1];
  renderTabs();
  await loadSession();
}

function renderTabs() {
  $('#tabs').innerHTML = sessions.map((s) => {
    const d = fmtDate(s.date);
    return `<button class="tab" role="tab" data-id="${esc(s.id)}" aria-selected="${s.id === cur.id}">${d.md}<small>${d.wd}요일</small></button>`;
  }).join('');
  $('#tabs').querySelectorAll('.tab').forEach((b) => (b.onclick = async () => {
    cur = sessions.find((s) => s.id === b.dataset.id);
    renderTabs();
    await loadSession();
  }));
}

async function loadSession() {
  $('#sessionTitle').textContent = cur.title;
  try {
    slotsData = (await api('/sessions/' + cur.id)).slots;
  } catch (e) {
    $('#slots').innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    return;
  }
  renderSlots();
}

function renderSlots() {
  if (!slotsData.length) { $('#slots').innerHTML = '<p class="empty">이 날짜에는 교시가 없어요.</p>'; return; }
  $('#slots').innerHTML = slotsData.map((s, i) => {
    const p = s.presentation;
    const cls = p ? (p.has_file ? 'done' : 'taken') : 'empty';
    return `<button class="slot ${cls}" data-i="${i}">
      <div class="time"><b>${s.period}교시</b><span>${fmtTime(s.start_time)}~${fmtTime(s.end_time)}</span></div>
      <div class="info">${p ? `<strong>${esc(p.topic)}</strong><span>${esc(p.student_name)}</span>` : '<span class="plus">+ 등록하기</span>'}</div>
      ${p ? `<span class="badge ${p.has_file ? 'ok' : 'warn'}">${p.has_file ? '📄 자료 제출' : '자료 미제출'}</span>` : ''}
    </button>`;
  }).join('');
  $('#slots').querySelectorAll('.slot').forEach((b) => (b.onclick = () => {
    const s = slotsData[b.dataset.i];
    s.presentation ? openDetail(s.presentation) : openRegister(s);
  }));
}

/* ── 등록 ── */
function openRegister(slot) {
  const body = openSheet(`<h3>${slot.period}교시 발표 등록</h3>
    <p class="who">${fmtTime(slot.start_time)}~${fmtTime(slot.end_time)}</p>
    <form id="regForm">
      <label>이름<input name="student_name" maxlength="20" required autocomplete="off"></label>
      <label>발표 주제<input name="topic" maxlength="60" required autocomplete="off"></label>
      <label>비밀번호 (4자 이상)<input name="password" type="password" minlength="4" maxlength="64" required autocomplete="new-password">
        <small>수정하거나 삭제할 때 필요해요. 꼭 기억하세요!</small></label>
      <label>발표 자료 PDF (선택)<input name="file" type="file" accept=".pdf,application/pdf">
        <small>지금 안 올려도 돼요. 등록한 뒤에 올릴 수 있어요.</small></label>
      <div class="row"><button type="button" class="ghost" data-close>취소</button><button class="primary">등록하기</button></div>
      <p class="err" id="err"></p>
    </form>`);
  $('#regForm', body).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('.primary', f);
    btn.disabled = true;
    $('#err', f).textContent = '';
    const file = f.file.files[0];
    try {
      const r = await api('/presentations', {
        method: 'POST',
        body: { slot_id: slot.id, student_name: f.student_name.value, topic: f.topic.value, password: f.password.value },
      });
      setTok(r.id, r.token);
      await loadSession();
      const p = slotsData.flatMap((s) => (s.presentation ? [s.presentation] : [])).find((x) => x.id === r.id);
      openDetail(p, { justRegistered: true, file });
    } catch (err) {
      $('#err', f).textContent = err.message;
      btn.disabled = false;
      if (err.status === 409) loadSession();
    }
  };
}

/* ── 상세 / 관리 ── */
function openDetail(p, opts = {}) {
  const t = tok(p.id);
  const body = openSheet(`<h3>${esc(p.topic)}</h3>
    <p class="who">👤 ${esc(p.student_name)}</p>
    ${opts.justRegistered ? '<p class="note ok">등록됐어요! PDF는 지금 또는 나중에 올릴 수 있어요.</p>' : ''}
    ${opts.message ? `<p class="err">${esc(opts.message)}</p>` : ''}
    <div class="row" style="justify-content:flex-start;margin-top:0">
      <button class="ghost" id="viewPdf" ${p.has_file ? '' : 'disabled'}>${p.has_file ? '📄 PDF 열기' : '자료 미제출'}</button>
      <button class="ghost" data-close>닫기</button>
    </div>
    <div id="manage"></div>`);
  $('#viewPdf', body).onclick = () => openPdf(p.id);
  if (t) renderManage(p, opts.file);
  else renderLock(p);
}

function renderLock(p) {
  const box = $('#manage');
  box.innerHTML = `<hr><h4>내 발표 수정 · 삭제</h4>
    <form id="pwForm"><label>비밀번호<input type="password" name="password" required autocomplete="current-password"></label>
    <div class="row"><button class="primary">확인</button></div><p class="err" id="pwErr"></p></form>`;
  $('#pwForm', box).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/presentations/${p.id}/verify`, { method: 'POST', body: { password: e.target.password.value } });
      setTok(p.id, r.token);
      openDetail(p);
    } catch (err) {
      $('#pwErr', box).textContent = err.message;
    }
  };
}

function expired(p) { clearTok(p.id); openDetail(p, { message: '시간이 지나 다시 비밀번호를 확인해야 해요' }); }

function renderManage(p, pendingFile) {
  const box = $('#manage');
  box.innerHTML = `<hr><h4>내 발표 관리</h4>
    <form id="editForm">
      <label>이름<input name="student_name" maxlength="20" value="${esc(p.student_name)}" required></label>
      <label>발표 주제<input name="topic" maxlength="60" value="${esc(p.topic)}" required></label>
      <label>새 비밀번호<input name="password" type="password" minlength="4" maxlength="64" autocomplete="new-password"><small>바꿀 때만 입력하세요</small></label>
      <div class="row"><button class="primary">저장하기</button></div><p class="err" id="editErr"></p>
    </form>
    <h4>📎 발표 자료 PDF</h4>
    <p class="hint">PDF만, 12MB 이하. 다시 올리면 AI 피드백이 새로 만들어져요.</p>
    <input type="file" id="pdfInput" accept=".pdf,application/pdf">
    <div id="upStatus"></div>
    <div id="fb"></div>
    <hr><button class="danger" id="delBtn">🗑 발표 삭제</button>`;

  $('#editForm', box).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const b = { student_name: f.student_name.value, topic: f.topic.value };
      if (f.password.value) b.password = f.password.value;
      await api('/presentations/' + p.id, { method: 'PATCH', token: tok(p.id), body: b });
      p.student_name = b.student_name.trim(); p.topic = b.topic.trim();
      toast('저장했어요');
      loadSession();
      openDetail(p);
    } catch (err) {
      if (err.status === 401) return expired(p);
      $('#editErr', box).textContent = err.message;
    }
  };

  $('#delBtn', box).onclick = async () => {
    if (!confirm('이 발표와 PDF를 삭제할까요? 되돌릴 수 없어요.')) return;
    try {
      await api('/presentations/' + p.id, { method: 'DELETE', token: tok(p.id) });
      clearTok(p.id);
      closeSheet();
      toast('삭제했어요');
      loadSession();
    } catch (err) {
      if (err.status === 401) return expired(p);
      toast(err.message);
    }
  };

  const up = $('#pdfInput', box);
  up.onchange = () => up.files[0] && doUpload(p, up.files[0]);
  if (pendingFile) doUpload(p, pendingFile);
  else if (p.has_file) loadFeedback(p);
  else $('#fb', box).innerHTML = '<p class="hint">PDF를 올리면 AI가 제목, 이름, 가독성, 슬라이드 수를 점검하고 발표 조언을 해줘요.</p>';
}

function showResult(p, r) {
  const fb = $('#fb');
  if (!fb) return;
  if (r.status === 'done') fb.innerHTML = renderFeedback(r.feedback);
  else if (r.status === 'analyzing') fb.innerHTML = '<p class="hint">AI가 아직 분석 중이에요. 잠시 뒤 다시 열어 보세요.</p>';
  else if (r.status === 'failed') {
    fb.innerHTML = '<p class="err">피드백을 만들지 못했어요. 다시 시도해 주세요.</p><button class="ghost" id="retry">다시 분석</button>';
    $('#retry').onclick = async () => {
      $('#fb').innerHTML = LOADING;
      try { showResult(p, await api(`/presentations/${p.id}/analyze`, { method: 'POST', token: tok(p.id), body: { retry: true } })); }
      catch (err) { if (err.status === 401) return expired(p); $('#fb').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    };
  } else fb.innerHTML = '<p class="hint">PDF를 올리면 AI 피드백이 만들어져요.</p>';
}

async function loadFeedback(p) {
  $('#fb').innerHTML = '<p class="hint">불러오는 중...</p>';
  try { showResult(p, await api(`/presentations/${p.id}/feedback`, { token: tok(p.id) })); }
  catch (err) { if (err.status === 401) return expired(p); $('#fb').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

async function doUpload(p, file) {
  const st = $('#upStatus');
  $('#fb').innerHTML = '';
  st.innerHTML = LOADING;
  $('#pdfInput').disabled = true;
  try {
    const r = await uploadPdf(p.id, file, tok(p.id));
    p.has_file = true;
    st.innerHTML = '<p class="note ok">PDF를 올렸어요</p>';
    const v = $('#viewPdf');
    if (v) { v.disabled = false; v.textContent = '📄 PDF 열기'; }
    showResult(p, r);
    loadSession();
  } catch (err) {
    if (err.status === 401) return expired(p);
    st.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  } finally {
    const i = $('#pdfInput');
    if (i) { i.disabled = false; i.value = ''; }
  }
}

init();
