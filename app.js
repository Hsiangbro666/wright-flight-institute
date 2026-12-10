'use strict';
/* 萊特兄弟飛行研究所 frontend.
   Source of truth = backend API (cloud DB). localStorage only keeps the
   login token and an offline draft cache — never the official record. */
const $ = id => document.getElementById(id);
const API_BASE = (window.WFI_CONFIG && window.WFI_CONFIG.API_BASE_URL || '').replace(/\/$/, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let session = null;   // {role, token, student?, class?, teacher?}
let progress = {};    // level1..level5
let currentLevel = 1;
let saveTimer = null;

async function api(path, { method = 'GET', body = null, token = session?.token } = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('連不上伺服器。請確認後端已部署，且 config.js 的 API_BASE_URL 設定正確。');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `發生錯誤（${res.status}）`);
  return data;
}
function completion() {
  return Math.round([1,2,3,4,5].filter(n => progress[`level${n}`]?.completed).length / 5 * 100);
}
function setSaveStatus(text) { $('saveStatus').textContent = text; }
function scheduleSave() {
  localStorage.setItem('wfiDraft', JSON.stringify(progress)); // offline cache only
  renderProgress();
  setSaveStatus('儲存中…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const r = await api('/api/me/progress', { method: 'PUT', body: { progress } });
      setSaveStatus(`✅ 已儲存到雲端（${new Date(r.updated_at).toLocaleTimeString('zh-TW')}）`);
    } catch (e) {
      setSaveStatus(`⚠️ 雲端儲存失敗：${e.message}（草稿已存在這台裝置）`);
    }
  }, 600);
}
function renderProgress() {
  const pct = completion();
  $('progressPct').textContent = pct + '%';
  $('progressFill').style.width = pct + '%';
  document.querySelectorAll('.level-btn').forEach(btn => {
    const n = Number(btn.dataset.level);
    btn.classList.toggle('active', n === currentLevel);
    btn.classList.toggle('done', Boolean(progress[`level${n}`]?.completed));
    btn.textContent = `${progress[`level${n}`]?.completed ? '✅' : '✈️'} 第${'一二三四五'[n-1]}關`;
  });
}
function setSession(s) {
  session = s;
  if (s) localStorage.setItem('wfiSession', JSON.stringify(s));
  else localStorage.removeItem('wfiSession');
  renderSession();
}
function renderSession() {
  const bar = $('sessionBar');
  bar.innerHTML = '';
  $('authPanel').classList.toggle('hidden', Boolean(session));
  $('studentPanel').classList.toggle('hidden', session?.role !== 'student');
  $('teacherPanel').classList.toggle('hidden', session?.role !== 'teacher');
  $('aiFab').classList.toggle('hidden', session?.role !== 'student');
  if (!session) return;
  const who = document.createElement('span');
  who.textContent = session.role === 'student'
    ? `研究員 ${session.student.name}（${session.class.name}）`
    : `教師 ${session.teacher.name || session.teacher.email}`;
  const out = document.createElement('button');
  out.className = 'secondary small'; out.textContent = '登出';
  out.onclick = () => { setSession(null); progress = {}; };
  bar.append(who, out);
}

/* ---------------- auth ---------------- */
$('tabStudent').onclick = () => switchTab(true);
$('tabTeacher').onclick = () => switchTab(false);
function switchTab(student) {
  $('tabStudent').classList.toggle('active', student);
  $('tabTeacher').classList.toggle('active', !student);
  $('studentJoinForm').classList.toggle('hidden', !student);
  $('teacherForm').classList.toggle('hidden', student);
}
$('studentJoinForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('studentMsg').textContent = '登入中…';
  try {
    const r = await api('/api/student/join', { method: 'POST', token: null, body: {
      classCode: $('joinCode').value, name: $('joinName').value,
      seat: $('joinSeat').value, pin: $('joinPin').value } });
    progress = r.progress || {};
    setSession({ role: 'student', token: r.token, student: r.student, class: r.class });
    $('welcome').textContent = `歡迎，研究員 ${r.student.name}！你正在「${r.class.name}」進行飛行研究。`;
    buildLevelNav(); showLevel(1); renderProgress();
    setSaveStatus('進度已從雲端載入，換裝置登入也會接著做。');
    $('studentPanel').scrollIntoView({ behavior: 'smooth' });
  } catch (err) { $('studentMsg').textContent = '⚠️ ' + err.message; }
});
async function teacherAuth(register) {
  $('teacherMsg').textContent = register ? '註冊中…' : '登入中…';
  try {
    const r = await api(register ? '/api/teacher/register' : '/api/teacher/login',
      { method: 'POST', token: null, body: {
        name: $('teacherName').value, email: $('teacherEmail').value,
        password: $('teacherPassword').value, setupCode: $('teacherSetup').value } });
    setSession({ role: 'teacher', token: r.token, teacher: r.teacher });
    await loadClasses();
  } catch (err) { $('teacherMsg').textContent = '⚠️ ' + err.message; }
}
$('teacherForm').addEventListener('submit', e => { e.preventDefault(); teacherAuth(false); });
$('teacherRegisterBtn').onclick = () => teacherAuth(true);

/* ---------------- student levels ---------------- */
function buildLevelNav() {
  const nav = $('levelNav'); nav.innerHTML = '';
  for (let n = 1; n <= 5; n++) {
    const b = document.createElement('button');
    b.className = 'level-btn'; b.dataset.level = n; b.type = 'button';
    b.onclick = () => showLevel(n);
    nav.appendChild(b);
  }
}
function showLevel(n) {
  currentLevel = n; renderProgress();
  [renderLevel1, renderLevel2, renderLevel3, renderLevel4, renderLevel5][n - 1]();
}
function quizBlock(container, levelKey, questions) {
  progress[levelKey] ||= { answers: {}, completed: false };
  const state = progress[levelKey];
  questions.forEach(q => {
    const box = document.createElement('article'); box.className = 'mission';
    const h = document.createElement('h3'); h.textContent = q.q; box.appendChild(h);
    const fb = document.createElement('p'); fb.className = 'feedback'; fb.setAttribute('aria-live', 'polite');
    q.options.forEach((opt, i) => {
      const b = document.createElement('button');
      b.className = 'choice'; b.type = 'button'; b.textContent = `${'ABC'[i]}. ${opt}`;
      if (state.answers[q.id] === i) b.classList.add(i === q.answer ? 'correct' : 'wrong');
      b.onclick = () => {
        state.answers[q.id] = i;
        box.querySelectorAll('.choice').forEach((c, j) => {
          c.classList.toggle('correct', j === i && i === q.answer);
          c.classList.toggle('wrong', j === i && i !== q.answer);
        });
        fb.textContent = i === q.answer ? `✅ 答對了！${q.explain}` : `🤔 再想想看。${q.explain}`;
        state.completed = questions.every(x => state.answers[x.id] === x.answer);
        scheduleSave();
      };
      box.appendChild(b);
    });
    if (state.answers[q.id] !== undefined)
      fb.textContent = state.answers[q.id] === q.answer ? `✅ 答對了！${q.explain}` : `🤔 再想想看。${q.explain}`;
    box.appendChild(fb); container.appendChild(box);
  });
}
function levelIntro(title, html) {
  const c = $('levelContent');
  c.innerHTML = `<article class="mission"><span class="tag">${esc(title)}</span>${html}</article>`;
  return c;
}
function renderLevel1() {
  const c = levelIntro('第一關 · 認識萊特兄弟', `
    <h3>🛩️ 從腳踏車店到天空</h3>
    <p>威爾伯與奧維爾・萊特兄弟原本在美國經營腳踏車店。他們仔細<b>觀察</b>鳥類飛行，
    用風洞做實驗，一次又一次測試機翼形狀。1903 年 12 月 17 日，他們的「飛行者一號」
    在北卡羅來納州小鷹鎮完成了人類第一次有動力、可控制的飛行——第一次只飛了 12 秒、約 36 公尺，
    但那是改變世界的一步！</p>
    <p>萊特兄弟成功的祕訣不只是想像力，還有：觀察 → 提出想法 → 做實驗 → 記錄數據 → 改良設計。
    這正是你接下來要做的事。</p>`);
  quizBlock(c, 'level1', [
    { id: 'q1', q: '萊特兄弟第一次成功飛行是在哪一年？',
      options: ['1803 年', '1903 年', '2003 年'], answer: 1,
      explain: '1903 年 12 月 17 日，「飛行者一號」第一次飛上天空。' },
    { id: 'q2', q: '萊特兄弟用什麼方法改良機翼設計？',
      options: ['用風洞做實驗、記錄數據', '完全靠猜測', '抄別人的作業'], answer: 0,
      explain: '他們建造風洞測試不同機翼形狀，用數據找出最好的設計。' },
    { id: 'q3', q: '第一次飛行大約持續多久？',
      options: ['12 秒', '12 分鐘', '12 小時'], answer: 0,
      explain: '第一次只有 12 秒，但證明了有動力飛行是可能的！' },
  ]);
}
function renderLevel2() {
  const c = levelIntro('第二關 · 觀察與推論', `
    <h3>👀 觀察 vs. 💭 推論</h3>
    <p><b>觀察</b>是直接用感官看到、聽到或測量到的事實；<b>推論</b>是根據觀察去猜測原因或結論。
    科學家會先分清楚這兩件事，才不會把猜測當成事實。</p>`);
  quizBlock(c, 'level2', [
    { id: 's1', q: '你看到紙飛機飛了 3 公尺後向左偏。以下哪一項是「觀察」？',
      options: ['左邊機翼一定比較重', '飛機飛約 3 公尺後向左偏', '一定是投擲力道不夠'], answer: 1,
      explain: '「飛 3 公尺後向左偏」是直接看到的現象；其他兩項是猜測原因的推論。' },
    { id: 's2', q: '窗外地面濕濕的，你說「昨晚一定下過雨」。這是？',
      options: ['觀察', '推論', '測量'], answer: 1,
      explain: '你觀察到地面濕，推論昨晚下過雨——也可能是有人灑水呢！' },
    { id: 's3', q: '用尺量出紙飛機飛了 4.2 公尺。這是？',
      options: ['觀察（測量）', '推論', '想像'], answer: 0,
      explain: '用工具測量出來的數據，也是一種觀察。' },
  ]);
}

function renderLevel3() {
  progress.level3 ||= { design: '', flights: ['', '', ''], note: '', completed: false };
  const s = progress.level3;
  const c = levelIntro('第三關 · 紙飛機設計實驗', `
    <h3>🧪 設計、試飛、記錄</h3>
    <p>選一種紙飛機設計，在安全空曠的地方試飛至少 3 次，用步數或捲尺量出距離（公尺）記錄下來。
    想一想：機翼大小、重量、左右平衡、空氣阻力，會怎麼影響飛行？</p>
    <label for="l3design">我選的設計</label>
    <select id="l3design">
      <option value="">— 請選擇 —</option>
      <option>經典箭型（尖頭、窄翼）</option>
      <option>寬翼滑翔型（大機翼）</option>
      <option>平頭穩定型</option>
      <option>自己改良的設計</option>
    </select>
    <div class="flight-grid">
      <div><label for="f1">第 1 次（公尺）</label><input id="f1" type="number" min="0" step="0.1" inputmode="decimal"></div>
      <div><label for="f2">第 2 次（公尺）</label><input id="f2" type="number" min="0" step="0.1" inputmode="decimal"></div>
      <div><label for="f3">第 3 次（公尺）</label><input id="f3" type="number" min="0" step="0.1" inputmode="decimal"></div>
    </div>
    <div id="flightStats" class="stats"></div>
    <label for="l3note">實驗觀察：飛機飛得怎麼樣？有沒有偏一邊、翻滾或很快掉下來？</label>
    <textarea id="l3note" placeholder="例如：第 2 次飛最遠，但最後向右偏……"></textarea>`);
  $('l3design').value = s.design || '';
  [1,2,3].forEach(i => { $(`f${i}`).value = s.flights[i-1] ?? ''; });
  $('l3note').value = s.note || '';
  const update = () => {
    s.design = $('l3design').value;
    s.flights = [1,2,3].map(i => $(`f${i}`).value);
    s.note = $('l3note').value;
    const nums = s.flights.map(Number).filter(n => Number.isFinite(n) && n > 0);
    s.completed = Boolean(s.design) && nums.length >= 3;
    const box = $('flightStats'); box.innerHTML = '';
    if (nums.length) {
      const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      const p = document.createElement('p');
      p.textContent = `📊 已記錄 ${nums.length} 次｜平均 ${avg.toFixed(2)} 公尺｜最遠 ${Math.max(...nums).toFixed(2)} 公尺`;
      box.appendChild(p);
      nums.forEach((n, i) => {
        const row = document.createElement('div'); row.className = 'bar-row';
        const label = document.createElement('span'); label.textContent = `第${i+1}次`;
        const bar = document.createElement('div'); bar.className = 'bar';
        bar.style.width = Math.max(4, n / Math.max(...nums) * 100) + '%';
        const val = document.createElement('span'); val.textContent = n.toFixed(2) + ' m';
        row.append(label, bar, val); box.appendChild(row);
      });
    }
    scheduleSave();
  };
  ['l3design','f1','f2','f3','l3note'].forEach(id =>
    $(id).addEventListener('input', update));
  update();
}
function textLevel(key, tag, html, fields) {
  progress[key] ||= { completed: false };
  const s = progress[key];
  const c = levelIntro(tag, html);
  fields.forEach(f => {
    const label = document.createElement('label');
    label.htmlFor = `${key}-${f.id}`; label.textContent = f.label;
    const ta = document.createElement('textarea');
    ta.id = `${key}-${f.id}`; ta.placeholder = f.placeholder || '';
    ta.value = s[f.id] || '';
    ta.addEventListener('input', () => {
      s[f.id] = ta.value;
      s.completed = fields.every(x => (s[x.id] || '').trim().length >= 5);
      scheduleSave();
      if (key === 'level5') renderSummary();
    });
    c.firstElementChild.append(label, ta);
  });
  return c;
}
function renderLevel4() {
  textLevel('level4', '第四關 · 創意飛行挑戰', `
    <h3>💡 改良你的紙飛機</h3>
    <p>根據第三關的實驗，你想怎麼改良設計？科學家在動手之前，會先寫下想法和預測，
    之後再用實驗檢查自己猜得對不對。</p>`, [
    { id: 'idea', label: '我的改良想法', placeholder: '例如：把機翼加寬，尾端微微向上折……' },
    { id: 'reason', label: '我這樣設計的理由', placeholder: '例如：寬一點的機翼可以抓住更多空氣，飛得更穩……' },
    { id: 'expected', label: '我預期會發生什麼事？', placeholder: '例如：平均距離會比上次多 1 公尺，而且不會向左偏……' },
  ]);
}
function renderLevel5() {
  const c = textLevel('level5', '第五關 · 學習反思', `
    <h3>📒 研究員的反思</h3>
    <p>回顧你的實驗：你發現了什麼？哪一次飛行最讓你驚訝？如果再做一次，你會改變什麼？</p>`, [
    { id: 'discovery', label: '我最重要的發現', placeholder: '例如：左右機翼一樣大時，飛機比較不會偏……' },
    { id: 'nextQuestion', label: '我還想研究的問題', placeholder: '例如：如果用比較厚的紙，會飛得更遠嗎？' },
  ]);
  const box = document.createElement('article');
  box.className = 'mission'; box.id = 'summaryBox';
  c.appendChild(box); renderSummary();
}
function renderSummary() {
  const box = $('summaryBox'); if (!box) return;
  const flights = (progress.level3?.flights || []).map(Number).filter(n => n > 0);
  const avg = flights.length ? (flights.reduce((a, b) => a + b, 0) / flights.length).toFixed(2) : '—';
  const rows = [
    ['完成進度', completion() + '%'],
    ['紙飛機設計', progress.level3?.design || '尚未選擇'],
    ['飛行紀錄', flights.length ? flights.map(n => n.toFixed(2) + ' m').join('、') + `（平均 ${avg} m）` : '尚未記錄'],
    ['創意改良', progress.level4?.idea || '尚未填寫'],
    ['我的發現', progress.level5?.discovery || '尚未填寫'],
  ];
  box.innerHTML = '<h3>🏅 我的學習歷程總整理</h3>';
  rows.forEach(([k, v]) => {
    const div = document.createElement('div'); div.className = 'record-item';
    const strong = document.createElement('strong'); strong.textContent = k;
    const p = document.createElement('p'); p.textContent = v;
    div.append(strong, p); box.appendChild(div);
  });
  if (completion() === 100) {
    const p = document.createElement('p'); p.className = 'feedback';
    p.textContent = '🎉 恭喜你完成全部研究任務，你是合格的飛行研究員了！';
    box.appendChild(p);
  }
}

/* ---------------- teacher dashboard ---------------- */
$('createClassForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const r = await api('/api/classes', { method: 'POST', body: { name: $('newClassName').value } });
    $('classMsg').textContent = `✅ 班級「${r.class.name}」建立完成，加入代碼：${r.class.code}（把代碼給學生）`;
    $('newClassName').value = '';
    await loadClasses();
  } catch (err) { $('classMsg').textContent = '⚠️ ' + err.message; }
});
async function loadClasses() {
  const box = $('classList'); box.innerHTML = '載入中…';
  try {
    const { classes } = await api('/api/classes');
    box.innerHTML = '';
    if (!classes.length) { box.textContent = '還沒有班級，先在上方建立一個吧。'; return; }
    classes.forEach(cls => {
      const card = document.createElement('article'); card.className = 'mission';
      const h = document.createElement('h3');
      h.textContent = `${cls.name}（代碼 ${cls.code}）`;
      const p = document.createElement('p');
      p.textContent = `學生 ${cls.studentCount} 人｜全班平均完成率 ${cls.avgCompletion}%｜已完成全部任務 ${cls.finishedCount} 人`;
      const view = document.createElement('button');
      view.textContent = '查看學生'; view.type = 'button';
      view.onclick = () => loadClassDetail(cls);
      const exp = document.createElement('button');
      exp.className = 'secondary'; exp.textContent = '匯出 CSV'; exp.type = 'button';
      exp.onclick = () => exportCsv(cls);
      card.append(h, p, view, exp); box.appendChild(card);
    });
  } catch (err) { box.textContent = '⚠️ ' + err.message; }
}
async function exportCsv(cls) {
  try {
    const res = await fetch(`${API_BASE}/api/classes/${cls.id}/export.csv`,
      { headers: { Authorization: `Bearer ${session.token}` } });
    if (!res.ok) throw new Error('匯出失敗');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = `${cls.name}-學習紀錄.csv`; a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) { $('classMsg').textContent = '⚠️ ' + err.message; }
}
async function loadClassDetail(cls) {
  const box = $('classDetail'); box.innerHTML = '載入中…';
  try {
    const { students } = await api(`/api/classes/${cls.id}/students`);
    box.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = `${cls.name} 學生名單`; box.appendChild(h);
    if (!students.length) { box.append('還沒有學生加入，把代碼 ' + cls.code + ' 給學生吧。'); return; }
    const table = document.createElement('table'); table.className = 'data-table';
    table.innerHTML = '<thead><tr><th>座號</th><th>姓名</th><th>完成率</th><th>最後更新</th><th></th></tr></thead>';
    const tbody = document.createElement('tbody');
    students.forEach(s => {
      const tr = document.createElement('tr');
      [s.seat || '—', s.name, s.completion + '%',
       s.updated_at ? new Date(s.updated_at).toLocaleString('zh-TW') : '—']
        .forEach(v => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
      const td = document.createElement('td');
      const b = document.createElement('button');
      b.className = 'secondary small'; b.textContent = '詳細紀錄'; b.type = 'button';
      b.onclick = () => loadStudentDetail(s.id);
      td.appendChild(b); tr.appendChild(td); tbody.appendChild(tr);
    });
    table.appendChild(tbody); box.appendChild(table);
    const detail = document.createElement('div'); detail.id = 'studentDetail'; box.appendChild(detail);
  } catch (err) { box.textContent = '⚠️ ' + err.message; }
}
async function loadStudentDetail(id) {
  const box = $('studentDetail'); box.innerHTML = '載入中…';
  try {
    const r = await api(`/api/students/${id}`);
    const d = r.progress || {};
    const flights = (d.level3?.flights || []).filter(x => x !== '');
    const rows = [
      ['學生', `${r.student.name}（座號 ${r.student.seat || '—'}）完成率 ${r.completion}%`],
      ['第一關 認識萊特兄弟', d.level1?.completed ? '✅ 完成' : '未完成'],
      ['第二關 觀察與推論', d.level2?.completed ? '✅ 完成' : '未完成'],
      ['紙飛機設計', d.level3?.design || '—'],
      ['三次飛行距離', flights.length ? flights.join(' m、') + ' m' : '—'],
      ['實驗觀察', d.level3?.note || '—'],
      ['創意設計', d.level4?.idea || '—'],
      ['設計理由', d.level4?.reason || '—'],
      ['預期結果', d.level4?.expected || '—'],
      ['學習反思', d.level5?.discovery || '—'],
      ['想研究的問題', d.level5?.nextQuestion || '—'],
    ];
    box.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = '學生詳細紀錄'; box.appendChild(h);
    rows.forEach(([k, v]) => {
      const div = document.createElement('div'); div.className = 'record-item';
      const strong = document.createElement('strong'); strong.textContent = k;
      const p = document.createElement('p'); p.textContent = v;
      div.append(strong, p); box.appendChild(div);
    });
    const ah = document.createElement('h4'); ah.textContent = '🤖 AI 導師互動摘要'; box.appendChild(ah);
    if (!r.aiInteractions.length) box.append('尚無 AI 互動紀錄。');
    r.aiInteractions.forEach(a => {
      const div = document.createElement('div'); div.className = 'record-item';
      const q = document.createElement('p'); q.textContent = '問：' + a.question;
      const ans = document.createElement('p'); ans.textContent = 'AI：' + a.answer_summary;
      div.append(q, ans); box.appendChild(div);
    });
  } catch (err) { box.textContent = '⚠️ ' + err.message; }
}

/* ---------------- AI tutor ---------------- */
$('aiFab').onclick = () => $('aiPanel').classList.toggle('hidden');
$('aiClose').onclick = () => $('aiPanel').classList.add('hidden');
function aiBubble(text, who) {
  const div = document.createElement('div');
  div.className = 'ai-msg ' + who; div.textContent = text;
  $('aiMessages').appendChild(div);
  $('aiMessages').scrollTop = $('aiMessages').scrollHeight;
  return div;
}
$('aiForm').addEventListener('submit', async e => {
  e.preventDefault();
  const message = $('aiInput').value.trim();
  if (!message) return;
  $('aiInput').value = '';
  aiBubble(message, 'me');
  const pending = aiBubble('AI 導師思考中…', 'ai');
  // Context = experiment data only. Never send student name/class to Gemini.
  const flights = (progress.level3?.flights || []).filter(x => x !== '');
  const context = [progress.level3?.design && `紙飛機設計：${progress.level3.design}`,
    flights.length && `飛行距離（公尺）：${flights.join('、')}`].filter(Boolean).join('；');
  try {
    const r = await api('/api/ai/chat', { method: 'POST', body: { message, context } });
    pending.textContent = r.answer;
  } catch (err) { pending.textContent = '⚠️ ' + err.message; }
});

/* ---------------- restore session ---------------- */
(async function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem('wfiSession') || 'null');
    if (!saved) return;
    session = saved;
    if (saved.role === 'student') {
      const r = await api('/api/me/progress');
      progress = r.progress || {};
      setSession(saved);
      $('welcome').textContent = `歡迎回來，研究員 ${saved.student.name}！（${saved.class.name}）`;
      buildLevelNav(); showLevel(1); renderProgress();
      setSaveStatus('進度已從雲端載入。');
    } else if (saved.role === 'teacher') {
      setSession(saved);
      await loadClasses();
    }
  } catch { setSession(null); }
})();
