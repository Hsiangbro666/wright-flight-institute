// Smoke test: boots backend on a test port with a temp local DB.
// Run: npm test   (no Supabase/Gemini keys needed)
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wfi-')), 'db.json');
process.env.SESSION_SECRET = 'test-secret';
delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.GEMINI_API_KEY; delete process.env.TEACHER_SETUP_CODE;
const server = require('./index.js');

let failures = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}
async function call(base, method, p, { token, body } = {}) {
  const r = await fetch(base + p, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, text };
}

server.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let r = await call(base, 'GET', '/api/health');
    check('health', r.status === 200 && r.data.ok && r.data.db === 'local-json-fallback', JSON.stringify(r.data));

    r = await call(base, 'POST', '/api/teacher/register',
      { body: { email: 'teacher@example.com', password: 'password123', name: '王老師' } });
    check('teacher register', r.status === 201 && r.data.token);
    const teacherToken = r.data.token;

    r = await call(base, 'POST', '/api/teacher/login',
      { body: { email: 'teacher@example.com', password: 'wrong-password' } });
    check('teacher login wrong password rejected', r.status === 401);
    r = await call(base, 'POST', '/api/teacher/login',
      { body: { email: 'teacher@example.com', password: 'password123' } });
    check('teacher login', r.status === 200 && r.data.token);

    r = await call(base, 'POST', '/api/classes', { token: teacherToken, body: { name: '五年一班' } });
    check('create class + code', r.status === 201 && /^[A-Z0-9]{6}$/.test(r.data.class.code), r.data.class?.code);
    const cls = r.data.class;

    r = await call(base, 'POST', '/api/student/join',
      { body: { classCode: cls.code, name: '小明', seat: '12', pin: '1234' } });
    check('student join', r.status === 200 && r.data.token && r.data.student.id);
    const studentToken = r.data.token, studentId = r.data.student.id;

    r = await call(base, 'POST', '/api/student/join',
      { body: { classCode: cls.code, name: '小明', seat: '12', pin: '9999' } });
    check('student wrong PIN rejected', r.status === 401);
    r = await call(base, 'POST', '/api/student/join',
      { body: { classCode: cls.code, name: '小明', seat: '12', pin: '1234' } });
    check('student rejoin same UUID (cross-device)', r.status === 200 && r.data.student.id === studentId);

    const progress = { level1: { completed: true, answers: { q1: '1903' } },
      level3: { completed: true, design: '寬翼型', flights: [3.2, 4.1, 3.8] } };
    r = await call(base, 'PUT', '/api/me/progress', { token: studentToken, body: { progress } });
    check('save progress', r.status === 200 && r.data.completion === 40, `completion=${r.data.completion}`);
    r = await call(base, 'GET', '/api/me/progress', { token: studentToken });
    check('load progress', r.status === 200 && r.data.progress.level3.flights[1] === 4.1);

    r = await call(base, 'GET', '/api/classes', { token: studentToken });
    check('student token forbidden from teacher API', r.status === 401);
    r = await call(base, 'POST', '/api/classes', { token: studentToken, body: { name: 'x' } });
    check('student cannot create class', r.status === 401);

    r = await call(base, 'GET', '/api/classes', { token: teacherToken });
    check('teacher class stats', r.status === 200 && r.data.classes[0].studentCount === 1 &&
      r.data.classes[0].avgCompletion === 40, JSON.stringify(r.data.classes[0]));
    r = await call(base, 'GET', `/api/classes/${cls.id}/students`, { token: teacherToken });
    check('teacher lists students', r.status === 200 && r.data.students[0].name === '小明');
    r = await call(base, 'GET', `/api/students/${studentId}`, { token: teacherToken });
    check('teacher student detail', r.status === 200 && r.data.progress.level3.design === '寬翼型');
    r = await call(base, 'GET', `/api/classes/${cls.id}/export.csv`, { token: teacherToken });
    check('CSV export', r.status === 200 && r.text.includes('小明') && r.text.includes('3.70'), r.text.split('\r\n')[1]);

    // second teacher must not see first teacher's class/student
    r = await call(base, 'POST', '/api/teacher/register',
      { body: { email: 'other@example.com', password: 'password123' } });
    const otherToken = r.data.token;
    r = await call(base, 'GET', `/api/classes/${cls.id}/students`, { token: otherToken });
    check('other teacher blocked from class', r.status === 404);
    r = await call(base, 'GET', `/api/students/${studentId}`, { token: otherToken });
    check('other teacher blocked from student', r.status === 404);

    r = await call(base, 'POST', '/api/ai/chat', { token: studentToken, body: { message: '紙飛機為什麼會飛？' } });
    check('AI graceful error without key', r.status === 503 && /GEMINI_API_KEY/.test(r.data.error), r.data.error);
    r = await call(base, 'POST', '/api/ai/chat', { body: { message: 'hi' } });
    check('AI requires student login', r.status === 401);

    r = await call(base, 'GET', '/');
    check('static frontend served', r.status === 200 && r.text.includes('萊特兄弟飛行研究所'));
  } catch (e) {
    console.error('ERROR', e); failures++;
  } finally {
    server.close();
    console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL TESTS PASSED');
    process.exit(failures ? 1 : 0);
  }
});
