// 分享版填表網頁：丟資料，一次產出整份 IEP。全部在瀏覽器處理；只有老師貼上自己的金鑰時，才連到選定的 AI 服務。
import { detectDocx, fillDocx, FILL_SCHEMA } from '../src/fill.js';
import { loadDocx } from '../src/package.js';
import { listProfileOptions } from '../src/options.js';
import { lintFillData } from '../src/lint.js';
import { deidentify, deidentifyFileName } from '../src/deid.js';
import { documentText } from '../src/textract.js';
import { buildWholePrompt, parseWholeReply, toWholeData, CONTINUE_PROMPT, DOMAIN_CHOICES } from '../src/whole.js';
import { buildDraftDocx } from '../src/draft.js';
import { PROVIDERS, generate, toBase64 } from '../src/ai.js';
import rules from '../data/v1/rules.json';
import nantou115 from '../data/v1/codes/nantou-115.json';

const CODE_TABLES = { 'nantou-115': nantou115 };
const $ = (id) => document.getElementById(id);
const state = {
  blank: null,
  blankName: '',
  options: null,
  students: [], // { file, bytes, name, text, replaced, residual, warnings, error }
  materials: [], // { name, text, attach }
  domains: [], // { name, teacher, materials }
  goalTables: [],
  profile: null,
  checks: [],
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = Boolean(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null && c !== false) e.append(c);
  return e;
}
const msg = (level, text) => el('div', { class: `msg ${level}` }, text);
const codes = () => CODE_TABLES[$('f-codes').value];
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function copyText(text, statusEl, okText) {
  try {
    await navigator.clipboard.writeText(text);
    statusEl.textContent = okText;
    return true;
  } catch {
    statusEl.textContent = '無法自動複製，請展開下方內容手動全選複製。';
    return false;
  }
}

/** 2026-08-31 → 115.08.31（民國年） */
function toRoc(iso) {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1]) - 1911}.${m[2]}.${m[3]}` : '';
}

// ---- 1. 空白表 ----
async function onBlank(file) {
  const box = $('detect');
  box.replaceChildren(msg('ok', `讀取中：${file.name}`));
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = await detectDocx(bytes);
    const { doc } = await loadDocx(bytes);
    state.blank = bytes;
    state.blankName = file.name;
    state.options = listProfileOptions(doc, detected.profile);
    const parts = [];
    if (detected.goalTables.length) {
      const g = detected.goalTables[0];
      parts.push(msg('ok', `找到學年／學期目標表（每張預留 ${g.slots} 個目標，目標多時會自動加列）。`));
      if (g.missing.length) parts.push(msg('warn', `目標表缺少欄位：${g.missing.join('、')}，這些內容不會填入。`));
    } else parts.push(msg('error', '找不到學年／學期目標表。可以改用「下載內容稿」。'));
    if (detected.profile.items.length) parts.push(msg('ok', `找到學生現況項目 ${detected.profile.items.length} 個：${detected.profile.items.map((i) => i.name).join('、')}。`));
    else parts.push(msg('warn', '找不到學生現況表：AI 只會寫目標，現況請自行填寫。'));
    box.replaceChildren(...parts);
    renderReview();
  } catch (e) {
    box.replaceChildren(msg('error', e.message));
  }
}

// ---- 2. 丟資料 ----
const WARN_TEXT = {
  'tracked-changes': '文件有追蹤修訂，建議先在 Word「接受所有修訂」再丟進來。',
  comments: '文件有註解，註解內容也已處理，請再確認。',
};
const warnText = (w) => (w.startsWith('images:') ? `有 ${w.slice(7)} 張圖片：圖片裡的文字無法去識別化，也不會放進提示詞。` : WARN_TEXT[w] ?? w);

function currentTermsKey() {
  const cls = $('f-class').value.trim();
  const terms = [$('deid-terms').value, cls].filter(Boolean).join('\n');
  const names = [$('f-student').value.trim(), ...state.domains.map((d) => d.teacher.trim())].filter((n) => n.length >= 2);
  return JSON.stringify([terms, names]);
}

async function deidStudent(s) {
  // 班級也當成要換掉的詞；學生姓名、教學者當成姓名處理
  const cls = $('f-class').value.trim();
  const terms = [$('deid-terms').value, cls].filter(Boolean).join('\n');
  const names = [$('f-student').value.trim(), ...state.domains.map((d) => d.teacher.trim())].filter((n) => n.length >= 2);
  s.termsKey = JSON.stringify([terms, names]);
  try {
    const { bytes, report } = await deidentify(s.bytes, { terms, names });
    s.name = deidentifyFileName(s.file, report);
    s.text = await documentText(bytes);
    s.replaced = Object.values(report.parts).reduce((a, t) => a + Object.values(t).reduce((x, y) => x + y, 0), 0);
    s.residual = report.residual.reduce((a, r) => a + r.count, 0);
    s.warnings = report.warnings;
    s.error = null;
    s.edited = false;
  } catch (e) {
    s.error = e.message;
    s.text = '';
  }
}

async function addStudents(files) {
  for (const f of files) {
    const s = { file: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
    await deidStudent(s);
    state.students.push(s);
  }
  renderStudents();
}

async function redoStudents() {
  for (const s of state.students) {
    // 老師改過的文字不覆蓋；換掉的詞和當初不同時提醒重新選檔
    if (s.edited) s.stale = s.termsKey !== currentTermsKey();
    else await deidStudent(s);
  }
  renderStudents();
}

function renderStudents() {
  $('student-files').replaceChildren(
    ...state.students.map((s, i) =>
      el(
        'li',
        {},
        el('div', { class: 'name' }, s.name || s.file),
        s.error
          ? msg('error', s.error)
          : msg(s.residual ? 'warn' : 'ok', s.residual ? `換掉 ${s.replaced} 處；重新掃描後還有 ${s.residual} 處可能是個資，請打開下面的文字檢查並刪改。` : `換掉 ${s.replaced} 處，重新掃描沒有發現殘留。`),
        ...(s.warnings ?? []).map((w) => msg('warn', warnText(w))),
        s.stale ? msg('warn', '你改過這份的文字，新加的換掉詞沒有套用到它。要套用請按「移除」再重新選這個檔案。') : null,
        s.error
          ? null
          : el(
              'details',
              {},
              el('summary', {}, '看去識別化後的文字（可以直接修改）'),
              el('textarea', { 'aria-label': `${s.name} 去識別化後的文字`, value: s.text, style: 'min-height:200px', oninput: (e) => { s.text = e.target.value; s.edited = true; } }),
            ),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { state.students.splice(i, 1); renderStudents(); } }, '移除')),
      ),
    ),
  );
}

async function addMaterials(files) {
  for (const f of files) {
    const lower = f.name.toLowerCase();
    const m = { name: f.name, text: '', attach: false, error: null, mime: '', bytes: null };
    try {
      if (/\.(docx|odt)$/.test(lower)) m.text = await documentText(new Uint8Array(await f.arrayBuffer()));
      else if (/\.(txt|md)$/.test(lower)) m.text = await f.text();
      else {
        m.attach = true;
        // 只有 PDF 與常見圖片能直接附給 AI；其他格式（例如 .pptx）只能請老師自己附在對話裡
        m.mime = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[lower.split('.').pop()] ?? '';
        if (m.mime) m.bytes = new Uint8Array(await f.arrayBuffer());
      }
    } catch (e) {
      m.error = e.message;
    }
    state.materials.push(m);
  }
  renderMaterials();
}

function renderMaterials() {
  $('material-files').replaceChildren(
    ...state.materials.map((m, i) =>
      el(
        'li',
        {},
        el('div', { class: 'name' }, m.name),
        m.error ? msg('error', m.error) : m.attach ? msg('warn', m.bytes ? `${(m.bytes.length / 1048576).toFixed(1)} MB。貼到 AI 對話時請附在同一則；用金鑰直接產生時網頁會自動附上。` : '這個格式網頁讀不了，也不能自動附給 AI：請轉成 PDF，或貼到 AI 對話時自己附上。') : msg('ok', `已讀入 ${m.text.length} 字，會放進提示詞。`),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { state.materials.splice(i, 1); renderMaterials(); } }, '移除')),
      ),
    ),
  );
  renderAttachList();
}

// ---- 3. 基本設定 ----
function toggleDomain(name, on) {
  const has = state.domains.find((d) => d.name === name);
  if (on && !has) state.domains.push({ name, teacher: '', materials: '' });
  if (!on && has) state.domains = state.domains.filter((d) => d.name !== name);
  renderDomains();
}

function renderDomains() {
  const all = [...DOMAIN_CHOICES.學科, ...DOMAIN_CHOICES.特需];
  const extra = state.domains.map((d) => d.name).filter((n) => !all.includes(n));
  $('domain-choices').replaceChildren(
    ...[...all, ...extra].map((name) =>
      el('label', {}, el('input', { type: 'checkbox', checked: state.domains.some((d) => d.name === name), onchange: (e) => toggleDomain(name, e.target.checked) }), name),
    ),
  );
  $('domain-table').hidden = !state.domains.length;
  $('domain-rows').replaceChildren(
    ...state.domains.map((d) =>
      el(
        'tr',
        {},
        el('th', { scope: 'row' }, d.name),
        el('td', {}, el('input', { type: 'text', value: d.teacher, 'aria-label': `${d.name} 教學者`, autocomplete: 'off', oninput: (e) => { d.teacher = e.target.value; syncTeacher(d); }, onchange: redoStudents })),
        el('td', {}, el('input', { type: 'text', value: d.materials, 'aria-label': `${d.name} 教材版本`, placeholder: '例：康軒三上（改編）', oninput: (e) => { d.materials = e.target.value; } })),
      ),
    ),
  );
}

function syncTeacher(d) {
  for (const t of state.goalTables) if (t.domain === d.name) t.teacher = d.teacher;
}

// ---- 4. 交給 AI ----
function promptInput() {
  return {
    studentCode: $('f-code').value.trim() || '學生',
    grade: $('f-grade').value.trim(),
    schoolYear: $('f-year').value.trim(),
    semester: $('f-sem').value,
    semesterStart: toRoc($('f-start').value),
    semesterEnd: toRoc($('f-end').value),
    domains: state.domains.map((d) => ({ name: d.name, materials: d.materials.trim() })),
    students: state.students.filter((s) => !s.error).map((s) => ({ name: s.name, text: s.text })),
    notes: $('notes').value,
    plan: $('plan').value,
    materials: state.materials.filter((m) => !m.attach && !m.error).map((m) => ({ name: m.name, text: m.text })),
    attachments: state.materials.filter((m) => m.attach).map((m) => m.name),
  };
}

/** 送出前的防呆：沒有資料、學生真名出現在提示詞裡。 */
function promptProblems(text) {
  const out = [];
  const name = $('f-student').value.trim();
  if (name && text.includes(name)) out.push(['error', `提示詞裡出現學生姓名「${name}」。請到 2 檢查去識別化後的文字或補充觀察，刪掉後再複製。`]);
  const cls = $('f-class').value.trim();
  if (cls && cls.length >= 2 && text.includes(cls)) out.push(['warn', `提示詞裡出現班級「${cls}」，建議加到「也要換掉的詞」。`]);
  for (const d of state.domains) if (d.teacher.trim().length >= 2 && text.includes(d.teacher.trim())) out.push(['warn', `提示詞裡出現教學者「${d.teacher.trim()}」，建議加到「也要換掉的詞」。`]);
  if (!state.domains.length) out.push(['warn', '還沒有勾選領域：AI 會自己判斷要寫哪些領域。']);
  if (!$('f-start').value || !$('f-end').value) out.push(['warn', '還沒有填學期起訖日：AI 切評量區間時沒有依據。']);
  if (!state.students.length && !$('notes').value.trim()) out.push(['warn', '還沒有學生資料或補充觀察：AI 只能寫很通用的目標。']);
  return out;
}

function renderAttachList() {
  const attach = state.materials.filter((m) => m.attach);
  $('attach-list').replaceChildren(...(attach.length ? [msg('warn', `貼上提示詞時，記得在同一則對話附上：${attach.map((m) => m.name).join('、')}。`)] : []));
}

async function copyPrompt() {
  const text = buildWholePrompt({ rules, codes: codes(), options: state.options, input: promptInput() });
  $('prompt-text').value = text;
  const problems = promptProblems(text);
  const status = $('copy-status');
  const blocking = problems.some(([level]) => level === 'error');
  renderAttachList();
  $('attach-list').append(...problems.map(([level, t]) => msg(level, t)));
  if (blocking) {
    status.textContent = '沒有複製。';
    return;
  }
  await copyText(text, status, `已複製（${text.length} 字）。到 AI 的對話框貼上送出。`);
}

function readReply() {
  const box = $('reply-status');
  const r = parseWholeReply($('reply').value);
  if (!r.ok) {
    if (r.truncated) {
      const st = el('span', { class: 'hint', role: 'status' });
      box.replaceChildren(
        msg('warn', 'AI 的回覆在中途被截斷了。請按下面的按鈕複製「請接著寫」，貼給同一個 AI；再把它接著寫的內容，貼在上面回覆框的最後面，然後再按一次「讀入回覆」。'),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'secondary', onclick: () => copyText(CONTINUE_PROMPT, st, '已複製，貼給同一個 AI。') }, '複製「請接著寫」'), st),
      );
    } else box.replaceChildren(msg('error', r.message));
    return;
  }
  applyReply(r.data, box);
}

const localInfo = () => ({ schoolYear: $('f-year').value.trim(), semester: $('f-sem').value, student: $('f-student').value.trim(), class: $('f-class').value.trim(), domains: state.domains });

/** 把 AI 的整份回覆放進第 5 步（可還原）。box：顯示結果的地方。 */
function applyReply(data, box, extra = []) {
  let whole;
  try {
    whole = toWholeData(data, localInfo(), state.options);
  } catch (e) {
    box.replaceChildren(msg('error', `回覆的內容格式不對：${e.message}`), ...extra);
    return false;
  }
  if (!whole.goalTables.length && !whole.profile) {
    box.replaceChildren(msg('error', '回覆裡沒有目標，也沒有現況。請確認貼上的是這個提示詞的回覆。'), ...extra);
    return false;
  }
  const previous = state.goalTables.length || state.profile ? structuredClone({ goalTables: state.goalTables, profile: state.profile, checks: state.checks }) : null;
  state.goalTables = whole.goalTables;
  state.profile = whole.profile;
  state.checks = whole.checks;
  state.rewriteNote = null;
  box.replaceChildren(
    msg('ok', `已讀入：${whole.goalTables.length} 個領域${whole.profile ? '、學生現況' : ''}。請到 5 檢查與修改。`),
    ...extra,
    previous
      ? el('div', { class: 'row' }, el('span', { class: 'hint' }, '原本 5 裡的內容已被這次的結果取代。'), el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { Object.assign(state, previous, { rewriteNote: null }); box.replaceChildren(msg('ok', '已還原成讀入前的內容。')); renderReview(); } }, '還原'))
      : '',
  );
  renderReview();
  $('h5-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}

// ---- 4b. 用金鑰直接產生 ----
let running = null;

function keyReady() {
  return $('k-key').value.trim();
}

function attachmentsForAi() {
  return state.materials.filter((m) => m.attach && m.bytes).map((m) => ({ name: m.name, mime: m.mime, base64: toBase64(m.bytes) }));
}

/** 呼叫一次並讀成物件；progress(text) 回報進度。 */
async function callAi(prompt, { attachments = [], signal, progress }) {
  const provider = $('k-provider').value;
  const r = await generate(provider, { key: keyReady(), model: $('k-model').value, prompt, attachments }, { signal, onText: (_, all) => progress?.(`收到 ${all.length} 字`) });
  const parsed = parseWholeReply(r.text);
  if (parsed.ok) return parsed.data;
  if (r.stop === 'max_tokens' || parsed.truncated) throw new Error('內容太長，AI 寫到一半被截斷。可以減少一次勾選的領域，或改用「貼到 AI 對話」。');
  throw new Error(parsed.message);
}

async function runWithKey() {
  const box = $('k-progress');
  if (!keyReady()) {
    box.replaceChildren(el('li', {}, msg('error', '請先貼上金鑰。')));
    return;
  }
  const input = promptInput();
  const check = buildWholePrompt({ rules, codes: codes(), options: state.options, input });
  const problems = promptProblems(check);
  if (problems.some(([level]) => level === 'error')) {
    box.replaceChildren(...problems.map(([level, t]) => el('li', {}, msg(level, t))));
    return;
  }
  const attachments = attachmentsForAi();
  const domainJobs = (state.domains.length ? state.domains : [null]).map((d) => ({
    kind: 'goals',
    label: d ? d.name : '目標（AI 判斷領域）',
    prompt: buildWholePrompt({ rules, codes: codes(), options: state.options, input: { ...input, domains: d ? [{ name: d.name, materials: d.materials.trim() }] : [] }, part: 'goals' }),
    attachments,
  }));
  const jobs = [...domainJobs, { kind: 'profile', label: '學生現況', prompt: buildWholePrompt({ rules, codes: codes(), options: state.options, input, part: 'profile' }), attachments: [] }];
  const rows = jobs.map((j) => {
    const st = el('span', { class: 'st' }, '等待中');
    return { li: el('li', {}, j.label, st), st };
  });
  box.replaceChildren(...rows.map((r) => r.li));
  running = new AbortController();
  $('k-run').disabled = true;
  $('k-stop').disabled = false;
  const merged = { goalTables: [], profile: null, checks: [] };
  let failed = null;
  for (const [k, job] of jobs.entries()) {
    const st = rows[k].st;
    st.className = 'st';
    st.textContent = '產生中…';
    try {
      const data = await callAi(job.prompt, { attachments: job.attachments, signal: running.signal, progress: (t) => { st.textContent = `產生中，${t}`; } });
      if (job.kind === 'goals' && !(Array.isArray(data.goalTables) && data.goalTables.length)) throw new Error('AI 沒有回傳這個領域的目標。');
      if (job.kind === 'profile' && !data.profile) throw new Error('AI 沒有回傳學生現況。');
      if (Array.isArray(data.goalTables)) merged.goalTables.push(...data.goalTables);
      if (data.profile) merged.profile = data.profile;
      if (Array.isArray(data.checks)) merged.checks.push(...data.checks.map((c) => (job.label === '學生現況' ? `（現況）${c}` : `（${job.label}）${c}`)));
      st.className = 'st ok';
      st.textContent = '完成';
    } catch (e) {
      st.className = 'st bad';
      st.textContent = e.name === 'AbortError' ? '已停止' : e.message;
      failed = e;
      break;
    }
  }
  for (const r of rows) if (r.st.textContent === '等待中') r.st.textContent = '沒有執行';
  running = null;
  $('k-run').disabled = false;
  $('k-stop').disabled = true;
  if (merged.goalTables.length || merged.profile) {
    const note = failed ? [msg('warn', '有部分沒有完成，先放進已完成的部分；可以再按一次「用金鑰產生整份」。')] : [];
    applyReply(merged, $('reply-status'), note);
    $('reply-status').prepend(msg('ok', `用 ${PROVIDERS[$('k-provider').value].label} 產生。`));
  }
}

function renderKeyPanel() {
  const p = PROVIDERS[$('k-provider').value];
  $('k-model').value = p.model;
  $('k-hint').textContent = `金鑰：${p.keyHint}。模型可以改成比較便宜的 ${p.cheap}。`;
  $('k-notice').replaceChildren(
    ...($('k-provider').value === 'gemini'
      ? [msg('warn', 'Gemini 免費方案送出的內容，Google 可能用來改進產品，也可能由人員審閱。學生資料已先去識別化；有付費方案的金鑰不在此限。')]
      : []),
  );
}

function selectTab(which) {
  for (const [tab, panel] of [['tab-copy', 'panel-copy'], ['tab-key', 'panel-key']]) {
    const on = tab === which;
    $(tab).setAttribute('aria-selected', String(on));
    $(tab).tabIndex = on ? 0 : -1;
    $(panel).hidden = !on;
  }
}

// ---- 5. 檢查與修改 ----
function currentData() {
  const local = { schoolYear: $('f-year').value.trim(), semester: $('f-sem').value, student: $('f-student').value.trim(), class: $('f-class').value.trim() };
  return {
    schema: FILL_SCHEMA,
    goalTables: state.goalTables.map((t) => ({ ...t, ...Object.fromEntries(Object.entries(local).filter(([, v]) => v)) })),
    ...(state.profile ? { profile: state.profile } : {}),
  };
}

let lintTimer = 0;
function relint() {
  clearTimeout(lintTimer);
  lintTimer = setTimeout(renderIssues, 250);
}

function codeSelect(key, value, label, onchange) {
  const list = Object.keys(codes()?.[key] ?? {});
  const opts = list.includes(value) || !value ? list : [value, ...list];
  return el(
    'select',
    { 'aria-label': label, onchange },
    el('option', { value: '' }, '—'),
    ...opts.map((c) => el('option', { value: c, ...(c === value ? { selected: true } : {}) }, list.includes(c) ? `${c} ${codes()[key][c]}` : `${c}（表上沒有）`)),
  );
}

function renderDomainReview(t, ti) {
  const annualList = el(
    'ol',
    { class: 'annual' },
    ...t.annualGoals.map((g, k) =>
      el(
        'li',
        {},
        el(
          'div',
          { class: 'line' },
          el('textarea', { 'aria-label': `${t.domain} 學年目標 ${k + 1}`, value: g, oninput: (e) => { t.annualGoals[k] = e.target.value; relint(); } }),
          el('button', { type: 'button', class: 'secondary icon-btn', 'aria-label': `刪除學年目標 ${k + 1}`, onclick: () => {
            // 學期目標以序號對應學年目標：刪掉一條後，對應它的學期目標一併刪除，後面的序號往前補
            const removed = t.semesterGoals.filter((g) => Number(g.annual) === k + 1).length;
            t.annualGoals.splice(k, 1);
            t.semesterGoals = t.semesterGoals
              .filter((g) => Number(g.annual) !== k + 1)
              .map((g) => (Number(g.annual) > k + 1 ? { ...g, annual: String(Number(g.annual) - 1) } : g));
            state.notice = removed ? `已刪除學年目標 ${k + 1}，以及對應它的 ${removed} 條學期目標。` : '';
            renderReview();
          } }, '刪除'),
        ),
        el('div', { id: `iss-${ti}-a-${k}` }),
      ),
    ),
  );
  const annualOptions = () => t.annualGoals.map((_, k) => String(k + 1));
  const rows = t.semesterGoals.map((g, k) => {
    const set = (key) => (e) => { g[key] = e.target.value; relint(); };
    const n = k + 1;
    const field = (label, control) => el('label', { class: 'mini' }, el('span', {}, label), control);
    return el(
      'li',
      { class: 'sg' },
      el(
        'div',
        { class: 'sg-main' },
        field(`目標 ${n}・學年`, el('select', { 'aria-label': `學期目標 ${n} 對應學年目標`, onchange: set('annual') }, ...[...new Set([...annualOptions(), g.annual].filter(Boolean))].map((a) => el('option', { value: a, ...(a === g.annual ? { selected: true } : {}) }, a)))),
        el('textarea', { 'aria-label': `學期目標 ${n}`, value: g.goal, oninput: set('goal') }),
      ),
      el(
        'div',
        { class: 'sg-meta' },
        field('起訖', el('input', { type: 'text', 'aria-label': `學期目標 ${n} 起訖`, value: g.span, oninput: set('span') })),
        field('方式', codeSelect('method', g.method, `學期目標 ${n} 評量方式`, set('method'))),
        field('支持', codeSelect('support', g.support, `學期目標 ${n} 評量支持`, set('support'))),
        field('標準', codeSelect('standard', g.standard, `學期目標 ${n} 評量標準`, set('standard'))),
        el('button', { type: 'button', class: 'secondary icon-btn', 'aria-label': `刪除學期目標 ${n}`, onclick: () => { t.semesterGoals.splice(k, 1); renderReview(); } }, '刪除'),
      ),
      el('div', { id: `iss-${ti}-s-${k}` }),
    );
  });
  return el(
    'details',
    { class: 'review-domain', open: true },
    el('summary', {}, t.domain || `領域 ${ti + 1}`, el('span', { class: 'count', id: `cnt-${ti}` })),
    el('div', { id: `iss-${ti}-t` }),
    el('h3', {}, '學年目標'),
    annualList,
    el('div', { class: 'row' }, el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { t.annualGoals.push(''); renderReview(); } }, '加一條學年目標')),
    el('h3', {}, '學期目標'),
    el('ol', { class: 'goals' }, ...rows),
    el(
      'div',
      { class: 'row' },
      el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { t.semesterGoals.push({ annual: '1', goal: '', span: '', method: '', support: '', standard: '' }); renderReview(); } }, '加一條學期目標'),
      el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { state.goalTables.splice(ti, 1); state.rewriteNote = null; renderReview(); } }, `移除「${t.domain}」`),
    ),
    rewriteBox(t, ti),
  );
}

function rewriteBox(t, ti) {
  const request = el('input', { type: 'text', 'aria-label': `要 AI 怎麼改「${t.domain}」`, placeholder: '要怎麼改？例：目標太難，拆成比較小的步驟（可以不寫）' });
  const out = el('div', { 'aria-live': 'polite' });
  const note = state.rewriteNote?.ti === ti ? state.rewriteNote : null;
  if (note)
    out.append(
      el(
        'div',
        { class: 'row' },
        msg('ok', `已重寫「${t.domain}」，請檢查上面的內容。`),
        el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => { state.goalTables[ti] = note.prev; state.rewriteNote = null; renderReview(); } }, '還原'),
      ),
    );
  return el(
    'div',
    { class: 'rewrite' },
    el('div', { class: 'row' }, request, el('button', { type: 'button', class: 'secondary', onclick: (e) => rewriteDomain(ti, request.value, out, e.target) }, '請 AI 重寫這個領域')),
    el('p', { class: 'hint' }, '有在 4 貼上金鑰時直接重寫；沒有的話會複製一段重寫用的提示詞，貼到 AI 後把回覆貼回這裡。'),
    out,
  );
}

function rewritePrompt(ti, request) {
  const t = state.goalTables[ti];
  const d = state.domains.find((x) => x.name === t.domain);
  const input = { ...promptInput(), domains: [{ name: t.domain, materials: d?.materials?.trim() ?? '' }] };
  return buildWholePrompt({ rules, codes: codes(), options: state.options, input, part: 'goals', rewrite: { table: t, request } });
}

/** 用 AI 的回覆取代 target 這個領域（用物件找位置，重寫期間被移除或換掉就不套用）；領域名稱與教學者沿用原本的。 */
function replaceDomain(target, data) {
  const ti = state.goalTables.indexOf(target);
  if (ti < 0) throw new Error('這個領域在重寫期間被移除或換掉了，沒有套用。');
  const old = target;
  const first = Array.isArray(data?.goalTables) ? data.goalTables[0] : null;
  if (!first) throw new Error('回覆裡沒有這個領域的目標。');
  const [table] = toWholeData({ goalTables: [{ ...first, domain: old.domain }] }, localInfo(), null).goalTables;
  state.rewriteNote = { ti, prev: structuredClone(old) };
  state.goalTables[ti] = { ...table, domain: old.domain, teacher: old.teacher };
  for (const c of Array.isArray(data.checks) ? data.checks : []) state.checks.push(`（${old.domain}，重寫）${c}`);
  renderReview();
}

async function rewriteDomain(ti, request, out, button) {
  const target = state.goalTables[ti];
  const prompt = rewritePrompt(ti, request);
  const problems = promptProblems(prompt).filter(([level]) => level === 'error');
  if (problems.length) {
    out.replaceChildren(...problems.map(([level, t]) => msg(level, t)));
    return;
  }
  if (keyReady()) {
    const st = el('span', { class: 'hint', role: 'status' }, '重寫中…');
    const ctrl = new AbortController();
    out.replaceChildren(el('div', { class: 'row' }, st, el('button', { type: 'button', class: 'secondary icon-btn', onclick: () => ctrl.abort() }, '停止')));
    button.disabled = true;
    try {
      const data = await callAi(prompt, { attachments: attachmentsForAi(), signal: ctrl.signal, progress: (t) => { st.textContent = `重寫中，${t}`; } });
      replaceDomain(target, data);
    } catch (e) {
      if (out.isConnected) out.replaceChildren(msg(e.name === 'AbortError' ? 'warn' : 'error', e.name === 'AbortError' ? '已停止重寫。' : e.message));
      else $('review-summary').append(msg('error', `「${target.domain}」重寫沒有套用：${e.name === 'AbortError' ? '已停止' : e.message}`));
    } finally {
      button.disabled = false;
    }
    return;
  }
  const st = el('span', { class: 'hint', role: 'status' });
  const reply = el('textarea', { 'aria-label': '貼上 AI 重寫的回覆', placeholder: '把 AI 的回覆整段貼在這裡' });
  const apply = el('button', {
    type: 'button',
    onclick: () => {
      const r = parseWholeReply(reply.value);
      if (!r.ok) {
        st.textContent = r.truncated ? '回覆被截斷了：請 AI 接著寫，接續內容貼在後面再按一次。' : r.message;
        return;
      }
      try {
        replaceDomain(target, r.data);
      } catch (e) {
        st.textContent = e.message;
      }
    },
  }, '套用重寫');
  out.replaceChildren(el('div', { class: 'row' }, st), reply, el('div', { class: 'row' }, apply));
  await copyText(prompt, st, '已複製重寫用的提示詞。到 AI 貼上送出，再把回覆貼在下面。');
}

function checkboxGroup(legend, options, selected, onchange) {
  return el(
    'fieldset',
    {},
    el('legend', {}, legend),
    el('div', { class: 'chips' }, ...options.map((o) => el('label', {}, el('input', { type: 'checkbox', checked: selected.includes(o), onchange: (e) => onchange(o, e.target.checked) }), o))),
  );
}

function toggleIn(obj, key, value, on) {
  const list = Array.isArray(obj[key]) ? obj[key] : [];
  obj[key] = on ? [...new Set([...list, value])] : list.filter((x) => x !== value);
}

function renderProfileReview() {
  const p = state.profile;
  if (!p) return null;
  p.items ??= {};
  const optionItems = state.options?.items ?? [];
  const names = optionItems.length ? optionItems.map((it) => it.name) : Object.keys(p.items);
  const parts = names.map((name) => {
    const it = optionItems.find((x) => x.name === name);
    const v = (p.items[name] ??= {});
    const picked = (v.check?.length ?? 0) + (v.needsCheck?.length ?? 0);
    return el(
      'details',
      { class: 'profile-item' },
      el('summary', {}, name, el('span', { class: 'count' }, picked || v.supplement ? `勾選 ${picked} 項${v.supplement ? '、有補充說明' : ''}` : 'AI 沒有寫')),
      it?.description.length ? checkboxGroup('現況勾選', it.description, v.check ?? [], (o, on) => toggleIn(v, 'check', o, on)) : null,
      el('label', { class: 'field' }, '補充說明', el('textarea', { value: v.supplement ?? '', oninput: (e) => { v.supplement = e.target.value; } })),
      it?.needs.length ? checkboxGroup('需求評估', it.needs, v.needsCheck ?? [], (o, on) => toggleIn(v, 'needsCheck', o, on)) : null,
    );
  });
  const sw = state.options?.strengths ?? [];
  return el(
    'details',
    { class: 'review-domain', open: true },
    el('summary', {}, '學生現況'),
    ...parts,
    el(
      'div',
      { class: 'profile-item' },
      el('h4', {}, '優勢與弱勢'),
      sw.length ? checkboxGroup('優勢', sw, p.strengths ?? [], (o, on) => toggleIn(p, 'strengths', o, on)) : null,
      el('label', { class: 'field' }, '優勢說明', el('textarea', { value: p.strengthsNote ?? '', oninput: (e) => { p.strengthsNote = e.target.value; } })),
      sw.length ? checkboxGroup('弱勢', sw, p.weaknesses ?? [], (o, on) => toggleIn(p, 'weaknesses', o, on)) : null,
      el('label', { class: 'field' }, '弱勢說明', el('textarea', { value: p.weaknessesNote ?? '', oninput: (e) => { p.weaknessesNote = e.target.value; } })),
      el('label', { class: 'field' }, '對普通班適應的影響', el('textarea', { value: p.impact ?? '', oninput: (e) => { p.impact = e.target.value; relint(); } })),
    ),
  );
}

function renderReview() {
  const blocks = state.goalTables.map(renderDomainReview);
  const notice = state.notice ? msg('ok', state.notice) : '';
  state.notice = '';
  $('review').replaceChildren(notice, ...blocks, renderProfileReview() ?? '', ...(state.checks.length ? [el('h3', {}, 'AI 請老師確認'), ...state.checks.map((c) => msg('warn', c))] : []));
  renderIssues();
}

function renderIssues() {
  const has = state.goalTables.length || state.profile;
  $('make-docx').disabled = !(state.blank && has);
  $('make-draft').disabled = !has;
  if (!has) {
    $('review-summary').replaceChildren(el('p', { class: 'hint' }, '讀入 AI 回覆後，這裡會列出每個領域的目標與學生現況。'));
    return;
  }
  const lint = lintFillData(currentData(), { codes: codes() });
  const errors = lint.filter((x) => x.level === 'error').length;
  const warns = lint.length - errors;
  const general = [];
  const slots = new Map();
  const put = (id, item) => (slots.get(id) ?? slots.set(id, []).get(id)).push(item);
  for (const x of lint) {
    const ti = state.goalTables.findIndex((t) => x.where === t.domain || x.where.startsWith(`${t.domain} `));
    const m = ti < 0 ? null : x.where.slice(state.goalTables[ti].domain.length).match(/(學年|學期)目標 (\d+)/);
    if (ti < 0) general.push(x);
    else if (!m) put(`iss-${ti}-t`, x);
    else put(`iss-${ti}-${m[1] === '學年' ? 'a' : 's'}-${Number(m[2]) - 1}`, x);
  }
  state.goalTables.forEach((t, ti) => {
    const mine = lint.filter((x) => x.where === t.domain || x.where.startsWith(`${t.domain} `));
    const e = mine.filter((x) => x.level === 'error').length;
    const cnt = $(`cnt-${ti}`);
    if (cnt) {
      cnt.textContent = `學年 ${t.annualGoals.length} 條、學期 ${t.semesterGoals.length} 條${mine.length ? `｜${e ? `${e} 個要修、` : ''}${mine.length - e} 個建議` : '｜檢查通過'}`;
      cnt.className = `count${e ? ' bad' : ''}`;
    }
  });
  for (const node of document.querySelectorAll('[id^="iss-"]')) {
    const items = slots.get(node.id) ?? [];
    node.replaceChildren(...items.map((x) => msg(x.level === 'error' ? 'error' : 'warn', x.message)));
    node.closest('.sg')?.classList.toggle('has-error', items.some((x) => x.level === 'error'));
  }
  $('review-summary').replaceChildren(
    msg(errors ? 'error' : warns ? 'warn' : 'ok', lint.length ? `檢查結果：${errors} 個要修、${warns} 個建議。問題標在各條目標下方。` : '檢查通過。'),
    ...general.map((x) => msg(x.level === 'error' ? 'error' : 'warn', `${x.where}：${x.message}`)),
  );
}

// ---- 6. 下載 ----
const baseName = () => (state.blankName || 'IEP.docx').replace(/\.docx$/i, '');

async function makeDocx() {
  const out = $('out');
  try {
    const { bytes, report } = await fillDocx(state.blank, currentData(), { partial: true });
    download(`${baseName()}-已填.docx`, bytes, DOCX);
    out.replaceChildren(
      msg('ok', `已下載：填入 ${report.filled.length} 項。請用 Word 打開檢查。`),
      ...report.unmatched.map((u) => msg('warn', `沒填進去：${u.field}${u.value ? `「${u.value}」` : ''}（${u.reason}）`)),
    );
  } catch (e) {
    out.replaceChildren(msg('error', e.message));
  }
}

async function makeDraft() {
  try {
    const bytes = await buildDraftDocx(currentData(), { codes: codes() });
    download('IEP-內容稿.docx', bytes, DOCX);
    $('out').replaceChildren(msg('ok', '已下載內容稿：依表格順序列出學年、學期目標與現況，可以複製到你們的表上。'));
  } catch (e) {
    $('out').replaceChildren(msg('error', e.message));
  }
}

const FORM_FIELDS = ['f-year', 'f-sem', 'f-start', 'f-end', 'f-grade', 'f-code', 'f-codes', 'notes', 'plan', 'deid-terms'];

function saveJson() {
  const form = Object.fromEntries(FORM_FIELDS.map((id) => [id, $(id).value]));
  const data = { ...currentData(), checks: state.checks, _form: { ...form, domains: state.domains } };
  download('IEP-資料檔.json', new TextEncoder().encode(JSON.stringify(data, null, 2)), 'application/json');
  $('out').replaceChildren(msg('ok', '已存成資料檔。檔案裡有學生姓名與班級，請放在安全的地方；學生資料檔本身沒有存進去，下次要重新選。'));
}

async function loadJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.schema !== FILL_SCHEMA) throw new Error(`資料檔格式要是 ${FILL_SCHEMA}`);
    state.goalTables = data.goalTables ?? [];
    state.profile = data.profile ?? null;
    state.checks = data.checks ?? [];
    state.rewriteNote = null;
    const f = data._form ?? {};
    for (const id of FORM_FIELDS) if (f[id] != null && $(id)) $(id).value = f[id];
    if (Array.isArray(f.domains)) state.domains = f.domains.map((d) => ({ name: d.name, teacher: d.teacher ?? '', materials: d.materials ?? '' }));
    else state.domains = state.goalTables.map((t) => ({ name: t.domain, teacher: t.teacher ?? '', materials: '' }));
    const t = state.goalTables[0];
    if (t) {
      $('f-student').value = t.student ?? '';
      $('f-class').value = t.class ?? '';
    }
    renderDomains();
    renderReview();
    $('out').replaceChildren(msg('ok', `已讀入：${state.goalTables.length} 個領域${state.profile ? '、現況' : ''}。`));
  } catch (e) {
    $('out').replaceChildren(msg('error', e.message));
  }
}

// ---- 初始化 ----
for (const [id, t] of Object.entries(CODE_TABLES)) $('f-codes').append(el('option', { value: id }, t.title));
renderDomains();
renderIssues();
$('pick-blank').addEventListener('change', (e) => e.target.files[0] && onBlank(e.target.files[0]));
$('pick-students').addEventListener('change', (e) => { addStudents([...e.target.files]); e.target.value = ''; });
$('pick-materials').addEventListener('change', (e) => { addMaterials([...e.target.files]); e.target.value = ''; });
$('deid-terms').addEventListener('change', redoStudents);
$('f-student').addEventListener('change', redoStudents);
$('f-class').addEventListener('change', redoStudents);
$('add-domain').addEventListener('click', () => {
  const name = $('custom-domain').value.trim();
  if (name) toggleDomain(name, true);
  $('custom-domain').value = '';
});
$('copy-prompt').addEventListener('click', copyPrompt);
for (const [id, p] of Object.entries(PROVIDERS)) $('k-provider').append(el('option', { value: id }, p.label));
renderKeyPanel();
$('k-provider').addEventListener('change', renderKeyPanel);
$('k-run').addEventListener('click', runWithKey);
$('k-stop').addEventListener('click', () => running?.abort());
for (const id of ['tab-copy', 'tab-key']) {
  $(id).addEventListener('click', () => selectTab(id));
  $(id).addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = id === 'tab-copy' ? 'tab-key' : 'tab-copy';
    selectTab(next);
    $(next).focus();
  });
}
$('prompt-details').addEventListener('toggle', () => {
  const text = buildWholePrompt({ rules, codes: codes(), options: state.options, input: promptInput() });
  $('prompt-text').value = text;
  renderAttachList();
  $('attach-list').append(...promptProblems(text).map(([level, t]) => msg(level, t)));
});
$('read-reply').addEventListener('click', readReply);
$('make-docx').addEventListener('click', makeDocx);
$('make-draft').addEventListener('click', makeDraft);
$('save-json').addEventListener('click', saveJson);
$('pick-data').addEventListener('change', (e) => e.target.files[0] && loadJson(e.target.files[0]));
$('f-codes').addEventListener('change', renderReview);

window.__fill = { state, onBlank, addStudents, addMaterials, readReply, makeDocx, currentData, toggleDomain, selectTab };
