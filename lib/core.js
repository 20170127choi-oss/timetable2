const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const BUCKET = 'presentations';
const MAX_SLIDES = parseInt(process.env.MAX_SLIDES || '5', 10);
// Gemini 인라인 요청 한도(약 20MB)에 base64 증가분(약 33%)을 고려한 값
const MAX_PDF_BYTES = 12 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function secret() {
  if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET 환경변수가 없습니다');
  return process.env.SESSION_SECRET;
}
const hmac = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

function makeToken(kind, id, ttlSec) {
  const payload = `${kind}|${id}|${Math.floor(Date.now() / 1000) + ttlSec}`;
  return `${Buffer.from(payload).toString('base64url')}.${hmac(payload)}`;
}

function readToken(token, kind) {
  try {
    const [p, sig] = String(token || '').split('.');
    const payload = Buffer.from(p, 'base64url').toString();
    const expected = hmac(payload);
    if (!sig || sig.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const [k, id, exp] = payload.split('|');
    if (k !== kind || Number(exp) < Date.now() / 1000) return null;
    return id;
  } catch {
    return null;
  }
}

function getCookie(req, name) {
  const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const isAdmin = (req) => readToken(getCookie(req, 'admin'), 'admin') === 'admin';

function safeEqual(a, b) {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

function needAdmin(ctx) {
  if (!isAdmin(ctx.req)) throw new HttpError(401, '교사 로그인이 필요해요');
}
function needEdit(ctx, id) {
  if (isAdmin(ctx.req)) return;
  if (readToken(bearer(ctx.req), 'edit') !== id) {
    throw new HttpError(401, '비밀번호를 먼저 확인해 주세요');
  }
}

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

module.exports = {
  sb, BUCKET, MAX_SLIDES, MAX_PDF_BYTES, HttpError,
  makeToken, readToken, isAdmin, safeEqual, needAdmin, needEdit, clean,
};
