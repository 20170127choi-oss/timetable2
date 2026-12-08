const bcrypt = require('bcryptjs');
const { PDFDocument } = require('pdf-lib');
const core = require('../lib/core');
const { analyzePdf } = require('../lib/gemini');
const { sb, BUCKET, HttpError, MAX_PDF_BYTES, clean, needAdmin, needEdit } = core;

const PUBLIC_COLS = 'id,slot_id,student_name,topic,file_path,file_name,feedback_status';
const pub = (p) => p && {
  id: p.id, slot_id: p.slot_id, student_name: p.student_name, topic: p.topic,
  has_file: !!p.file_path, file_name: p.file_name,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TIME_RE = /^\d{2}:\d{2}$/;

async function getPres(id, cols = '*') {
  const { data } = await sb.from('presentations').select(cols).eq('id', id).maybeSingle();
  if (!data) throw new HttpError(404, '발표를 찾을 수 없어요');
  return data;
}

async function removeFiles(paths) {
  const list = (paths || []).filter(Boolean);
  if (list.length) await sb.storage.from(BUCKET).remove(list);
}

async function removeFilesForSessions(sessionIds) {
  if (!sessionIds.length) return;
  const { data: slots } = await sb.from('slots').select('id').in('session_id', sessionIds);
  const slotIds = (slots || []).map((s) => s.id);
  if (!slotIds.length) return;
  const { data: pres } = await sb.from('presentations').select('file_path').in('slot_id', slotIds);
  await removeFiles((pres || []).map((p) => p.file_path));
}

const routes = [];
const add = (method, pattern, fn) =>
  routes.push({ method, re: new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), fn });

/* ───────── 학생(공개) ───────── */

add('GET', '/sessions', async () => {
  const { data, error } = await sb.from('sessions').select('id,title,date').order('date');
  if (error) throw error;
  return { sessions: data };
});

add('GET', '/sessions/:id', async (ctx, id) => {
  const { data: session } = await sb.from('sessions').select('id,title,date').eq('id', id).maybeSingle();
  if (!session) throw new HttpError(404, '날짜를 찾을 수 없어요');
  const { data: slots } = await sb.from('slots').select('id,period,start_time,end_time').eq('session_id', id).order('period');
  const ids = (slots || []).map((s) => s.id);
  let pres = [];
  if (ids.length) {
    const r = await sb.from('presentations').select(PUBLIC_COLS).in('slot_id', ids);
    pres = r.data || [];
  }
  const bySlot = Object.fromEntries(pres.map((p) => [p.slot_id, pub(p)]));
  return { session, slots: (slots || []).map((s) => ({ ...s, presentation: bySlot[s.id] || null })) };
});

add('POST', '/presentations', async ({ body }) => {
  const name = clean(body.student_name, 20);
  const topic = clean(body.topic, 60);
  const pw = String(body.password || '');
  if (!name || !topic) throw new HttpError(400, '이름과 발표 주제를 입력해 주세요');
  if (pw.length < 4 || pw.length > 64) throw new HttpError(400, '비밀번호는 4자 이상이어야 해요');
  const { data: slot } = await sb.from('slots').select('id').eq('id', body.slot_id).maybeSingle();
  if (!slot) throw new HttpError(404, '시간표 칸을 찾을 수 없어요');
  const hash = await bcrypt.hash(pw, 10);
  const { data, error } = await sb.from('presentations')
    .insert({ slot_id: slot.id, student_name: name, topic, password_hash: hash })
    .select('id').single();
  if (error) {
    if (error.code === '23505') throw new HttpError(409, '이미 다른 친구가 등록했어요');
    throw error;
  }
  return { id: data.id, token: core.makeToken('edit', data.id, 7200) };
});

add('POST', '/presentations/:id/verify', async ({ body }, id) => {
  const p = await getPres(id, 'id,password_hash,failed_attempts,locked_until');
  if (p.locked_until && new Date(p.locked_until) > new Date()) {
    const min = Math.ceil((new Date(p.locked_until) - new Date()) / 60000);
    throw new HttpError(429, `비밀번호를 여러 번 틀려서 잠겼어요. ${min}분 뒤에 다시 시도해 주세요`);
  }
  const ok = await bcrypt.compare(String(body.password || ''), p.password_hash);
  if (!ok) {
    const n = (p.failed_attempts || 0) + 1;
    const upd = n >= 5
      ? { failed_attempts: 0, locked_until: new Date(Date.now() + 10 * 60000).toISOString() }
      : { failed_attempts: n };
    await sb.from('presentations').update(upd).eq('id', id);
    await sleep(400);
    throw new HttpError(403, n >= 5 ? '5번 틀려서 10분간 잠겼어요' : `비밀번호가 달라요 (${n}/5)`);
  }
  await sb.from('presentations').update({ failed_attempts: 0, locked_until: null }).eq('id', id);
  return { token: core.makeToken('edit', id, 7200) };
});

add('PATCH', '/presentations/:id', async (ctx, id) => {
  needEdit(ctx, id);
  const b = ctx.body;
  const upd = { updated_at: new Date().toISOString() };
  if (b.student_name !== undefined) {
    upd.student_name = clean(b.student_name, 20);
    if (!upd.student_name) throw new HttpError(400, '이름을 입력해 주세요');
  }
  if (b.topic !== undefined) {
    upd.topic = clean(b.topic, 60);
    if (!upd.topic) throw new HttpError(400, '발표 주제를 입력해 주세요');
  }
  if (b.password) {
    if (String(b.password).length < 4) throw new HttpError(400, '비밀번호는 4자 이상이어야 해요');
    upd.password_hash = await bcrypt.hash(String(b.password), 10);
    upd.failed_attempts = 0;
    upd.locked_until = null;
  }
  const { error } = await sb.from('presentations').update(upd).eq('id', id);
  if (error) throw error;
  return { ok: true };
});

add('DELETE', '/presentations/:id', async (ctx, id) => {
  needEdit(ctx, id);
  const p = await getPres(id, 'id,file_path');
  await removeFiles([p.file_path]);
  const { error } = await sb.from('presentations').delete().eq('id', id);
  if (error) throw error;
  return { ok: true };
});

add('POST', '/presentations/:id/upload-url', async (ctx, id) => {
  needEdit(ctx, id);
  await getPres(id, 'id');
  const path = `${id}/${Date.now()}.pdf`;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { signedUrl: data.signedUrl, path };
});

add('POST', '/presentations/:id/analyze', async (ctx, id) => {
  needEdit(ctx, id);
  const p = await getPres(id);
  if (p.feedback_status === 'analyzing' && Date.now() - new Date(p.updated_at) < 90000) {
    throw new HttpError(429, '이미 분석 중이에요. 잠시 뒤에 다시 시도해 주세요');
  }
  const path = ctx.body.path || p.file_path;
  if (!path) throw new HttpError(400, '올려둔 PDF가 없어요');
  if (!new RegExp(`^${id}/[\\w.-]+\\.pdf$`).test(path)) throw new HttpError(400, '잘못된 파일 경로예요');

  const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(path);
  if (dlErr || !blob) throw new HttpError(400, '업로드된 파일을 찾을 수 없어요');
  const buf = Buffer.from(await blob.arrayBuffer());

  const reject = async (msg) => {
    if (path !== p.file_path) await removeFiles([path]);
    throw new HttpError(400, msg);
  };
  if (buf.length > MAX_PDF_BYTES) await reject('파일이 너무 커요 (12MB 이하)');
  if (buf.subarray(0, 5).toString() !== '%PDF-') await reject('PDF 파일이 아니에요');
  let pageCount;
  try {
    pageCount = (await PDFDocument.load(buf)).getPageCount(); // 암호화/손상 파일은 여기서 실패
  } catch {
    await reject('열 수 없는 PDF예요 (암호가 걸렸거나 손상된 파일)');
  }

  const now = new Date().toISOString();
  await sb.from('presentations').update({
    file_path: path,
    file_name: clean(ctx.body.file_name, 100) || p.file_name || 'slides.pdf',
    file_uploaded_at: now,
    feedback: null,
    feedback_error: null,
    feedback_status: 'analyzing',
    updated_at: now,
  }).eq('id', id);
  if (p.file_path && p.file_path !== path) await removeFiles([p.file_path]);

  try {
    const feedback = await analyzePdf(buf, pageCount, p.student_name);
    await sb.from('presentations')
      .update({ feedback, feedback_status: 'done', updated_at: new Date().toISOString() })
      .eq('id', id).eq('file_path', path); // 분석 중 파일이 바뀌었다면 저장하지 않음
    return { status: 'done', feedback };
  } catch (e) {
    console.error('analyze failed', e);
    await sb.from('presentations')
      .update({ feedback_status: 'failed', feedback_error: String(e.message).slice(0, 300), updated_at: new Date().toISOString() })
      .eq('id', id).eq('file_path', path);
    return { status: 'failed', feedback: null };
  }
});

add('GET', '/presentations/:id/feedback', async (ctx, id) => {
  needEdit(ctx, id);
  const p = await getPres(id, 'feedback,feedback_status,feedback_error,file_path');
  return { status: p.feedback_status, feedback: p.feedback, error: ctx.req && core.isAdmin(ctx.req) ? p.feedback_error : undefined };
});

add('GET', '/presentations/:id/file', async (ctx, id) => {
  const p = await getPres(id, 'file_path');
  if (!p.file_path) throw new HttpError(404, '올려진 PDF가 없어요');
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(p.file_path, 3600);
  if (error) throw error;
  return { url: data.signedUrl };
});

/* ───────── 교사(관리자) ───────── */

add('POST', '/admin/login', async ({ body, res }) => {
  const ok = process.env.ADMIN_PASSWORD && core.safeEqual(String(body.password || ''), process.env.ADMIN_PASSWORD);
  if (!ok) {
    await sleep(600);
    throw new HttpError(403, '비밀번호가 달라요');
  }
  const token = core.makeToken('admin', 'admin', 12 * 3600);
  res.setHeader('Set-Cookie', `admin=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${12 * 3600}`);
  return { ok: true };
});

add('POST', '/admin/logout', async ({ res }) => {
  res.setHeader('Set-Cookie', 'admin=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
  return { ok: true };
});

add('GET', '/admin/me', async (ctx) => ({ admin: core.isAdmin(ctx.req) }));

add('POST', '/admin/sessions', async (ctx) => {
  needAdmin(ctx);
  const title = clean(ctx.body.title, 60);
  const date = String(ctx.body.date || '');
  const slots = Array.isArray(ctx.body.slots) ? ctx.body.slots : [];
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '제목과 날짜를 확인해 주세요');
  if (!slots.length || slots.length > 20) throw new HttpError(400, '교시는 1~20개로 설정해 주세요');
  const rows = slots.map((s) => {
    if (!TIME_RE.test(s.start_time) || !TIME_RE.test(s.end_time)) throw new HttpError(400, '시간 형식이 올바르지 않아요');
    return { period: parseInt(s.period, 10), start_time: s.start_time, end_time: s.end_time };
  });
  const { data: session, error } = await sb.from('sessions').insert({ title, date }).select('id').single();
  if (error) throw error;
  const { error: e2 } = await sb.from('slots').insert(rows.map((r) => ({ ...r, session_id: session.id })));
  if (e2) {
    await sb.from('sessions').delete().eq('id', session.id);
    throw e2;
  }
  return { id: session.id };
});

add('PATCH', '/admin/sessions/:id', async (ctx, id) => {
  needAdmin(ctx);
  const upd = {};
  if (ctx.body.title !== undefined) upd.title = clean(ctx.body.title, 60);
  if (ctx.body.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ctx.body.date)) throw new HttpError(400, '날짜 형식이 올바르지 않아요');
    upd.date = ctx.body.date;
  }
  const { error } = await sb.from('sessions').update(upd).eq('id', id);
  if (error) throw error;
  return { ok: true };
});

add('DELETE', '/admin/sessions/:id', async (ctx, id) => {
  needAdmin(ctx);
  await removeFilesForSessions([id]);
  const { error } = await sb.from('sessions').delete().eq('id', id);
  if (error) throw error;
  return { ok: true };
});

add('GET', '/admin/presentations', async (ctx) => {
  needAdmin(ctx);
  const { data, error } = await sb.from('presentations')
    .select('id,student_name,topic,file_path,file_name,feedback_status,slot:slots(period,start_time,session:sessions(title,date))');
  if (error) throw error;
  return { presentations: data.map((p) => ({ ...pub(p), feedback_status: p.feedback_status, slot: p.slot })) };
});

add('POST', '/admin/wipe', async (ctx) => {
  needAdmin(ctx);
  if (ctx.body.confirm !== '전체삭제') throw new HttpError(400, '확인 문구가 달라요');
  const { data } = await sb.from('sessions').select('id');
  const ids = (data || []).map((s) => s.id);
  await removeFilesForSessions(ids);
  if (ids.length) await sb.from('sessions').delete().in('id', ids);
  return { ok: true, deleted: ids.length };
});

/* ───────── 라우터 ───────── */

module.exports = async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname.replace(/^\/api/, '').replace(/\/$/, '') || '/';
    const ctx = { req, res, body: req.body && typeof req.body === 'object' ? req.body : {} };
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = path.match(r.re);
      if (!m) continue;
      const data = await r.fn(ctx, ...m.slice(1));
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(data);
    }
    throw new HttpError(404, '존재하지 않는 주소예요');
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.status(status).json({ error: status === 500 ? '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요' : e.message });
  }
};
