// 萊特兄弟飛行研究所 — backend (Node 18+, built-ins only, no npm deps)
// Secrets come ONLY from environment variables. Never commit real keys.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, '..');
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-insecure-secret-change-me';
if (!process.env.SESSION_SECRET) console.warn('[warn] SESSION_SECRET not set — using dev fallback. Set it in production!');
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const TEACHER_SETUP_CODE = process.env.TEACHER_SETUP_CODE || '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'https://hsiangbro666.github.io,http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map(s => s.trim()).filter(Boolean);

/* ---------------- DB layer ----------------
   Production: Supabase Postgres via PostgREST, service-role key server-side only.
   Dev/demo fallback: local JSON file. The fallback is NOT cloud sync. */
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'db.json');
let localDb = null;
function loadLocal() {
  if (localDb) return localDb;
  try { localDb = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { localDb = { teachers: [], classes: [], students: [], progress: [], ai_interactions: [] }; }
  for (const t of ['teachers','classes','students','progress','ai_interactions']) localDb[t] ||= [];
  return localDb;
}
function saveLocal() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(localDb, null, 2));
}
async function sb(method, table, { query = '', body = null, prefer = '' } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`Supabase ${table} ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}
const enc = encodeURIComponent;
// Generic table ops used by both backends. filters = {col: value} equality only.
const db = {
  async select(table, filters = {}) {
    if (USE_SUPABASE) {
      const q = Object.entries(filters).map(([k, v]) => `${k}=eq.${enc(v)}`).join('&');
      return sb('GET', table, { query: `?select=*${q ? '&' + q : ''}` });
    }
    return loadLocal()[table].filter(r => Object.entries(filters).every(([k, v]) => String(r[k]) === String(v)));
  },
  async insert(table, row) {
    if (USE_SUPABASE) {
      const rows = await sb('POST', table, { body: row, prefer: 'return=representation' });
      return rows[0];
    }
    loadLocal()[table].push(row); saveLocal(); return row;
  },
  async upsertProgress(row) {
    if (USE_SUPABASE) {
      const rows = await sb('POST', 'progress', {
        query: '?on_conflict=student_id', body: row,
        prefer: 'return=representation,resolution=merge-duplicates',
      });
      return rows[0];
    }
    const d = loadLocal(); const i = d.progress.findIndex(p => p.student_id === row.student_id);
    if (i >= 0) d.progress[i] = row; else d.progress.push(row);
    saveLocal(); return row;
  },
};

/* ---------------- auth helpers ---------------- */
const b64u = b => Buffer.from(b).toString('base64url');
function signToken(payload, days) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + days * 86400 };
  const head = b64u(JSON.stringify(body));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(head).digest('base64url');
  return `${head}.${sig}`;
}
function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [head, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SESSION_SECRET).update(head).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const payload = JSON.parse(Buffer.from(head, 'base64url').toString());
    if (payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch { return null; }
}
function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(secret, salt, 64).toString('hex')}`;
}
function checkSecret(secret, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(secret, salt, 64).toString('hex');
  return hash.length === calc.length && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(calc));
}
const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
function classCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(6), b => chars[b % chars.length]).join('');
}
function completionOf(data) {
  if (!data || typeof data !== 'object') return 0;
  const done = [1,2,3,4,5].filter(n => data[`level${n}`] && data[`level${n}`].completed).length;
  return Math.round(done / 5 * 100);
}

/* ---------------- http helpers ---------------- */
function cors(req, res) {
  const origin = req.headers.origin || '';
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (ALLOWED_ORIGINS.includes(origin) || local) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
}
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
const fail = (res, status, msg) => send(res, status, { error: msg });
function readBody(req, limit = 100 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
function auth(req, role) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const payload = verifyToken(token);
  if (!payload || (role && payload.role !== role)) return null;
  return payload;
}
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

/* AI rate limit: per student + IP, 20 requests / 10 minutes */
const aiHits = new Map();
function aiRateLimited(key) {
  const t = Date.now(), windowMs = 10 * 60 * 1000;
  const hits = (aiHits.get(key) || []).filter(x => t - x < windowMs);
  hits.push(t); aiHits.set(key, hits);
  return hits.length > 20;
}

async function teacherClass(teacherId, classId) {
  const rows = await db.select('classes', { id: classId });
  return rows[0] && rows[0].teacher_id === teacherId ? rows[0] : null;
}
async function studentsWithProgress(classId) {
  const students = await db.select('students', { class_id: classId });
  const out = [];
  for (const s of students) {
    const p = (await db.select('progress', { student_id: s.id }))[0];
    out.push({ id: s.id, name: s.name, seat: s.seat, created_at: s.created_at,
      completion: p ? p.completion : 0, updated_at: p ? p.updated_at : null });
  }
  return out.sort((a, b) => String(a.seat).localeCompare(String(b.seat), 'zh-Hant', { numeric: true }) || a.name.localeCompare(b.name, 'zh-Hant'));
}
const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;

const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js',
  '/style.css': 'style.css', '/config.js': 'config.js' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  cors(req, res);
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (p === '/api/health' && req.method === 'GET') {
      return send(res, 200, { ok: true, db: USE_SUPABASE ? 'supabase' : 'local-json-fallback',
        ai: GEMINI_API_KEY ? 'configured' : 'missing GEMINI_API_KEY', model: GEMINI_MODEL });
    }

    /* ---------- teacher auth ---------- */
    if (p === '/api/teacher/register' && req.method === 'POST') {
      const b = await readBody(req);
      const email = str(b.email, 120).toLowerCase(), password = String(b.password || ''), name = str(b.name, 60);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 8)
        return fail(res, 400, '請輸入正確的 Email，密碼至少 8 個字元。');
      if (TEACHER_SETUP_CODE && b.setupCode !== TEACHER_SETUP_CODE)
        return fail(res, 403, '教師註冊代碼不正確，請向管理者索取。');
      if ((await db.select('teachers', { email })).length) return fail(res, 409, '這個 Email 已經註冊過了，請直接登入。');
      const teacher = await db.insert('teachers',
        { id: uuid(), email, name, password_hash: hashSecret(password), created_at: now() });
      return send(res, 201, { token: signToken({ role: 'teacher', sub: teacher.id }, 7),
        teacher: { id: teacher.id, email, name } });
    }
    if (p === '/api/teacher/login' && req.method === 'POST') {
      const b = await readBody(req);
      const email = str(b.email, 120).toLowerCase();
      const teacher = (await db.select('teachers', { email }))[0];
      if (!teacher || !checkSecret(String(b.password || ''), teacher.password_hash))
        return fail(res, 401, 'Email 或密碼不正確。');
      return send(res, 200, { token: signToken({ role: 'teacher', sub: teacher.id }, 7),
        teacher: { id: teacher.id, email: teacher.email, name: teacher.name } });
    }

    /* ---------- classes (teacher) ---------- */
    if (p === '/api/classes' && req.method === 'POST') {
      const t = auth(req, 'teacher'); if (!t) return fail(res, 401, '請先以教師身分登入。');
      const b = await readBody(req);
      const name = str(b.name, 60); if (!name) return fail(res, 400, '請輸入班級名稱。');
      let code = classCode();
      while ((await db.select('classes', { code })).length) code = classCode();
      const cls = await db.insert('classes', { id: uuid(), teacher_id: t.sub, name, code, created_at: now() });
      return send(res, 201, { class: cls });
    }
    if (p === '/api/classes' && req.method === 'GET') {
      const t = auth(req, 'teacher'); if (!t) return fail(res, 401, '請先以教師身分登入。');
      const classes = await db.select('classes', { teacher_id: t.sub });
      const out = [];
      for (const c of classes) {
        const students = await studentsWithProgress(c.id);
        out.push({ ...c, studentCount: students.length,
          avgCompletion: students.length ? Math.round(students.reduce((a, s) => a + s.completion, 0) / students.length) : 0,
          finishedCount: students.filter(s => s.completion === 100).length });
      }
      return send(res, 200, { classes: out });
    }
    let m = p.match(/^\/api\/classes\/([\w-]+)\/students$/);
    if (m && req.method === 'GET') {
      const t = auth(req, 'teacher'); if (!t) return fail(res, 401, '請先以教師身分登入。');
      const cls = await teacherClass(t.sub, m[1]); if (!cls) return fail(res, 404, '找不到這個班級，或你沒有權限。');
      return send(res, 200, { class: cls, students: await studentsWithProgress(cls.id) });
    }
    m = p.match(/^\/api\/classes\/([\w-]+)\/export\.csv$/);
    if (m && req.method === 'GET') {
      const t = auth(req, 'teacher'); if (!t) return fail(res, 401, '請先以教師身分登入。');
      const cls = await teacherClass(t.sub, m[1]); if (!cls) return fail(res, 404, '找不到這個班級，或你沒有權限。');
      const students = await db.select('students', { class_id: cls.id });
      const header = ['班級','座號','姓名','完成率%','第一關','第二關','紙飛機設計','飛行1(m)','飛行2(m)','飛行3(m)','平均距離(m)',
        '創意設計','設計理由','預期結果','學習反思','最後更新'];
      const lines = [header.map(csvCell).join(',')];
      for (const s of students) {
        const prog = (await db.select('progress', { student_id: s.id }))[0];
        const d = prog ? prog.data : {};
        const flights = (d.level3 && Array.isArray(d.level3.flights)) ? d.level3.flights : [];
        const nums = flights.map(Number).filter(n => Number.isFinite(n) && n > 0);
        lines.push([cls.name, s.seat, s.name, prog ? prog.completion : 0,
          d.level1?.completed ? '完成' : '', d.level2?.completed ? '完成' : '',
          d.level3?.design || '', flights[0] ?? '', flights[1] ?? '', flights[2] ?? '',
          nums.length ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2) : '',
          d.level4?.idea || '', d.level4?.reason || '', d.level4?.expected || '',
          d.level5?.discovery || '', prog ? prog.updated_at : ''].map(csvCell).join(','));
      }
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="class-${cls.code}.csv"` });
      return res.end('﻿' + lines.join('\r\n'));
    }
    m = p.match(/^\/api\/students\/([\w-]+)$/);
    if (m && req.method === 'GET') {
      const t = auth(req, 'teacher'); if (!t) return fail(res, 401, '請先以教師身分登入。');
      const student = (await db.select('students', { id: m[1] }))[0];
      if (!student || !(await teacherClass(t.sub, student.class_id)))
        return fail(res, 404, '找不到這位學生，或你沒有權限。');
      const prog = (await db.select('progress', { student_id: student.id }))[0];
      const ai = await db.select('ai_interactions', { student_id: student.id });
      return send(res, 200, {
        student: { id: student.id, name: student.name, seat: student.seat, created_at: student.created_at },
        completion: prog ? prog.completion : 0, updated_at: prog ? prog.updated_at : null,
        progress: prog ? prog.data : {},
        aiInteractions: ai.slice(-20).map(a => ({ question: a.question, answer_summary: a.answer_summary, created_at: a.created_at })),
      });
    }

    /* ---------- student join / progress ---------- */
    if (p === '/api/student/join' && req.method === 'POST') {
      const b = await readBody(req);
      const code = str(b.classCode, 12).toUpperCase(), name = str(b.name, 40),
        seat = str(b.seat, 10), pin = String(b.pin || '');
      if (!code || !name) return fail(res, 400, '請輸入班級代碼和姓名或暱稱。');
      if (!/^\d{4}$/.test(pin)) return fail(res, 400, '請設定 4 位數字 PIN，換裝置時要用它找回進度。');
      const cls = (await db.select('classes', { code }))[0];
      if (!cls) return fail(res, 404, '找不到這個班級代碼，請確認老師給的代碼。');
      const existing = (await db.select('students', { class_id: cls.id }))
        .find(s => s.name === name && String(s.seat || '') === seat);
      let student = existing;
      if (existing) {
        if (!checkSecret(pin, existing.pin_hash))
          return fail(res, 401, '這個姓名已經存在，但 PIN 不正確。如果是第一次來，請換個暱稱或加座號。');
      } else {
        student = await db.insert('students', { id: uuid(), class_id: cls.id, name, seat,
          pin_hash: hashSecret(pin), created_at: now() });
      }
      const prog = (await db.select('progress', { student_id: student.id }))[0];
      return send(res, 200, { token: signToken({ role: 'student', sub: student.id, classId: cls.id }, 30),
        student: { id: student.id, name: student.name, seat: student.seat },
        class: { id: cls.id, name: cls.name }, progress: prog ? prog.data : {}, completion: prog ? prog.completion : 0 });
    }
    if (p === '/api/me/progress' && req.method === 'GET') {
      const s = auth(req, 'student'); if (!s) return fail(res, 401, '請先以學生身分登入。');
      const prog = (await db.select('progress', { student_id: s.sub }))[0];
      return send(res, 200, { progress: prog ? prog.data : {}, completion: prog ? prog.completion : 0,
        updated_at: prog ? prog.updated_at : null });
    }
    if (p === '/api/me/progress' && req.method === 'PUT') {
      const s = auth(req, 'student'); if (!s) return fail(res, 401, '請先以學生身分登入。');
      const b = await readBody(req, 64 * 1024);
      if (!b.progress || typeof b.progress !== 'object' || Array.isArray(b.progress))
        return fail(res, 400, '進度格式不正確。');
      const row = { student_id: s.sub, data: b.progress, completion: completionOf(b.progress), updated_at: now() };
      await db.upsertProgress(row);
      return send(res, 200, { ok: true, completion: row.completion, updated_at: row.updated_at });
    }

    /* ---------- Gemini AI tutor ---------- */
    if (p === '/api/ai/chat' && req.method === 'POST') {
      const s = auth(req, 'student'); if (!s) return fail(res, 401, '請先以學生身分登入，才能和 萊特兄弟聊天。');
      const b = await readBody(req, 16 * 1024);
      const message = str(b.message, 500);
      const context = str(b.context, 500); // experiment numbers/design only — never name/class
      if (!message) return fail(res, 400, '請輸入想問的問題。');
      if (aiRateLimited(`${s.sub}:${req.socket.remoteAddress}`))
        return fail(res, 429, '問得太快囉，先想一想，過幾分鐘再問 萊特兄弟。');
      if (!GEMINI_API_KEY)
        return fail(res, 503, '萊特兄弟還沒設定好（後端缺少 GEMINI_API_KEY），請老師完成設定後再試。');
      const system = '你是萊特兄弟（威爾伯與奧維爾），在「萊特兄弟飛行研究所」陪國小五、六年級學生探索飛行科學。' +
        '用繁體中文、簡單友善的語言回答，一般回答控制在 180 字以內；如果學生完成五關並請你分析討論，可以用約 300 字，先肯定發現，再分析機翼長短、平衡、重量或角度可能造成的問題，最後提出兩個討論問題。不要直接給出所有答案，' +
        '多用問題引導學生自己推理；可以解釋紙飛機原理（機翼、重量、平衡、空氣阻力），' +
        '協助區分「觀察」和「推論」，並針對實驗數據提問、鼓勵嘗試不同設計。' +
        '不要詢問或記錄學生的姓名、學校、地址等個人資料；如果學生提到個資，溫和提醒不要分享，' +
        '並把話題帶回飛行科學。只談科學學習相關話題。';
      let answer;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: (context ? `我的實驗狀況：${context}\n` : '') + message }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 600 },
          }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`Gemini ${r.status}`);
        answer = data.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('').trim();
        if (!answer) throw new Error('empty answer');
      } catch (e) {
        console.error('[ai]', e.message);
        return fail(res, 502, '萊特兄弟暫時連不上，請稍後再試一次。');
      }
      // Log summary for teacher view; no personal data (name/class never sent to Gemini).
      try {
        await db.insert('ai_interactions', { id: uuid(), student_id: s.sub,
          question: message.slice(0, 200), answer_summary: answer.slice(0, 200), created_at: now() });
      } catch (e) { console.error('[ai log]', e.message); }
      return send(res, 200, { answer });
    }

    if (p.startsWith('/api/')) return fail(res, 404, '找不到這個 API。');

    /* ---------- static frontend (local / Render testing) ---------- */
    const file = STATIC[p];
    if (file && req.method === 'GET') {
      const full = path.join(ROOT, file);
      if (fs.existsSync(full)) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'text/plain' });
        return res.end(fs.readFileSync(full));
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) fail(res, 500, '伺服器發生錯誤，請稍後再試。');
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(
    `Wright Flight Institute backend on :${PORT} db=${USE_SUPABASE ? 'supabase' : 'local-json-fallback'} ai=${GEMINI_API_KEY ? 'on' : 'off'}`));
}
module.exports = server;
