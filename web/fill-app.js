// 分享版填表網頁：全部在瀏覽器處理，不連網。
import { detectDocx, fillDocx, FILL_SCHEMA } from '../src/fill.js';
import { loadDocx } from '../src/package.js';
import { listProfileOptions } from '../src/options.js';
import { lintFillData } from '../src/lint.js';
import { buildGoalPrompt, buildProfilePrompt, parseAiJson, toGoalTables } from '../src/prompt.js';
import { buildDraftDocx } from '../src/draft.js';
import rules from '../data/v1/rules.json';
import nantou115 from '../data/v1/codes/nantou-115.json';

const CODE_TABLES = { 'nantou-115': nantou115 };
const $ = (id) => document.getElementById(id);
const state = { blank: null, blankName: '', detected: null, options: null, goalTables: [], profile: null };

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) e.append(c);
  return e;
}
const msg = (level, text) => el('div', { class: `msg ${level}` }, text);
const codes = () => CODE_TABLES[$('f-codes').value];

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function copyText(text, statusId) {
  try {
    await navigator.clipboard.writeText(text);
    $(statusId).textContent = '已複製，貼到你慣用的 AI（ChatGPT、Gemini、Claude…）。';
  } catch {
    $(statusId).textContent = '無法自動複製，請展開「看提示詞內容」手動全選複製。';
  }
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
    state.detected = detected;
    state.options = listProfileOptions(doc, detected.profile);
    const parts = [];
    if (detected.goalTables.length) {
      const g = detected.goalTables[0];
      parts.push(msg('ok', `找到學年／學期目標表 ${detected.goalTables.length} 張（第 ${g.table + 1} 個表格，每張預留 ${g.slots} 個目標，目標多時會自動加列）。`));
      if (g.missing.length) parts.push(msg('warn', `目標表缺少欄位：${g.missing.join('、')}，這些內容不會填入。`));
    } else parts.push(msg('error', '找不到學年／學期目標表。可以改用「下載內容稿」。'));
    if (detected.profile.items.length) parts.push(msg('ok', `找到學生現況項目 ${detected.profile.items.length} 個：${detected.profile.items.map((i) => i.name).join('、')}。`));
    else parts.push(msg('warn', '找不到學生現況表，第 4 步無法使用。'));
    const fields = detected.goalTables.flatMap((g) => g.fields.map((f) => `${f.name}（表 ${g.table + 1}、第 ${f.row + 1} 列、第 ${f.col + 1} 欄）`));
    parts.push(el('details', {}, el('summary', {}, '欄位位置'), el('p', { class: 'hint' }, fields.join('；'))));
    box.replaceChildren(...parts);
    renderProfileInputs();
    refreshButtons();
  } catch (e) {
    box.replaceChildren(msg('error', e.message));
  }
}

// ---- 3. 目標 ----
function addPeriodRow(p = {}) {
  const n = $('periods').children.length + 1;
  const input = (cls, val, label) => el('input', { type: 'text', class: cls, value: val ?? '', 'aria-label': `區間 ${n} ${label}` });
  $('periods').append(
    el('tr', {}, el('td', {}, input('p-label', p.label ?? `第 ${n} 次段考前`, '名稱')), el('td', {}, input('p-start', p.start, '開始')), el('td', {}, input('p-end', p.end, '結束')), el('td', {}, input('p-units', p.units, '單元'))),
  );
}
function periods() {
  return [...$('periods').children].map((tr) => ({
    label: tr.querySelector('.p-label').value.trim(),
    start: tr.querySelector('.p-start').value.trim(),
    end: tr.querySelector('.p-end').value.trim(),
    units: tr.querySelector('.p-units').value.trim(),
  }));
}
function goalInput() {
  return {
    studentCode: $('f-code').value.trim(),
    grade: $('g-grade').value.trim(),
    materialGrade: $('g-level').value.trim(),
    schoolYear: $('f-year').value.trim(),
    semester: $('f-sem').value,
    domain: $('g-domain').value.trim(),
    materials: $('g-materials').value.trim(),
    periods: periods(),
    units: $('g-units').value.trim(),
    strengths: $('g-strengths').value.trim(),
    weaknesses: $('g-weak').value.trim(),
    needs: $('g-needs').value.trim(),
    special: [{ name: $('g-special').value.trim(), mode: $('g-special-mode').value, notes: $('g-special-notes').value.trim() }],
  };
}
function goalPrompt() {
  const text = buildGoalPrompt({ rules, codes: codes(), input: goalInput() });
  $('goal-prompt').value = text;
  return text;
}

function addGoals() {
  const out = $('goal-list');
  try {
    const ai = parseAiJson($('goal-reply').value);
    const tables = toGoalTables(ai, { teacher: $('g-teacher').value.trim() });
    if (!tables.length) throw new Error('回覆裡沒有 goalTables。');
    for (const t of tables) if (!t.domain) t.domain = $('g-domain').value.trim();
    state.goalTables.push(...tables);
    state.lastChecks = ai.checks ?? [];
    $('goal-reply').value = '';
    renderGoals();
  } catch (e) {
    out.prepend(msg('error', e.message));
  }
}

function currentData() {
  const local = { schoolYear: $('f-year').value.trim(), semester: $('f-sem').value, student: $('f-student').value.trim(), class: $('f-class').value.trim() };
  return {
    schema: FILL_SCHEMA,
    goalTables: state.goalTables.map((t) => ({ ...t, ...Object.fromEntries(Object.entries(local).filter(([, v]) => v)) })),
    ...(state.profile ? { profile: state.profile } : {}),
  };
}

function renderGoals() {
  const out = $('goal-list');
  const lint = lintFillData(currentData(), { codes: codes() });
  const blocks = state.goalTables.map((t, i) => {
    const rows = t.semesterGoals.map((g, k) =>
      el('tr', {}, el('td', {}, String(k + 1)), el('td', {}, g.annual), el('td', {}, g.goal), el('td', {}, g.span), el('td', {}, `${g.method}／${g.support}／${g.standard}`)),
    );
    return el(
      'details',
      { open: i === state.goalTables.length - 1 },
      el('summary', {}, `${t.domain}：學年目標 ${t.annualGoals.length} 條、學期目標 ${t.semesterGoals.length} 條`),
      el('ol', {}, ...t.annualGoals.map((g) => el('li', {}, g))),
      el('table', {}, el('thead', {}, el('tr', {}, ...['#', '學年', '學期目標', '起訖', '方式／支持／標準'].map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, ...rows)),
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'secondary', onclick: () => { state.goalTables.splice(i, 1); renderGoals(); } }, `移除「${t.domain}」`)),
    );
  });
  const issues = lint.map((x) => msg(x.level === 'error' ? 'error' : 'warn', `${x.where}：${x.message}`));
  const checks = (state.lastChecks ?? []).map((c) => msg('warn', `AI 提醒老師確認：${c}`));
  out.replaceChildren(
    ...blocks,
    ...(lint.length ? [el('h3', {}, `檢查結果（${lint.filter((x) => x.level === 'error').length} 個要修、${lint.filter((x) => x.level !== 'error').length} 個建議）`), ...issues] : state.goalTables.length ? [msg('ok', '檢查通過。')] : []),
    ...checks,
  );
  refreshButtons();
}

// ---- 4. 現況 ----
function renderProfileInputs() {
  const items = state.options?.items ?? [];
  $('profile-hint').textContent = items.length ? '只寫有觀察的項目即可，沒寫的項目 AI 不會勾選。' : '這份表找不到學生現況項目。';
  $('profile-items').replaceChildren(
    ...items.map((it, k) =>
      el('div', {}, el('label', { class: 'field', for: `obs-${k}` }, it.name), el('textarea', { id: `obs-${k}`, 'data-item': it.name, placeholder: '老師觀察（去識別化）' })),
    ),
  );
}
function profilePrompt() {
  const observations = {};
  for (const t of document.querySelectorAll('#profile-items textarea')) if (t.value.trim()) observations[t.dataset.item] = t.value.trim();
  return buildProfilePrompt({ rules, options: state.options, input: { studentCode: $('f-code').value.trim(), grade: $('g-grade').value.trim(), general: $('p-general').value.trim(), observations } });
}
function addProfile() {
  const out = $('profile-result');
  try {
    const ai = parseAiJson($('profile-reply').value);
    if (!ai.profile) throw new Error('回覆裡沒有 profile。');
    state.profile = ai.profile;
    const n = Object.keys(ai.profile.items ?? {}).length;
    out.replaceChildren(msg('ok', `已套用現況：${n} 個項目${ai.profile.impact ? '，含普通班適應影響' : ''}。產生檔案時會檢查選項是否對得上表格。`), ...(ai.checks ?? []).map((c) => msg('warn', `AI 提醒老師確認：${c}`)));
    refreshButtons();
  } catch (e) {
    out.replaceChildren(msg('error', e.message));
  }
}

// ---- 5. 產生 ----
function refreshButtons() {
  $('make-docx').disabled = !(state.blank && (state.goalTables.length || state.profile));
  $('copy-profile-prompt').disabled = !(state.options?.items ?? []).length;
}
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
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
function saveJson() {
  const data = { ...currentData(), _form: { goalInput: goalInput(), teacher: $('g-teacher').value.trim() } };
  download('IEP-資料檔.json', new TextEncoder().encode(JSON.stringify(data, null, 2)), 'application/json');
}
async function loadJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.schema !== FILL_SCHEMA) throw new Error(`資料檔格式要是 ${FILL_SCHEMA}`);
    state.goalTables = data.goalTables ?? [];
    state.profile = data.profile ?? null;
    const t = state.goalTables[0];
    if (t) {
      $('f-year').value = t.schoolYear ?? $('f-year').value;
      $('f-sem').value = t.semester || $('f-sem').value;
      $('f-student').value = t.student ?? '';
      $('f-class').value = t.class ?? '';
    }
    renderGoals();
    $('out').replaceChildren(msg('ok', `已讀入：${state.goalTables.length} 個領域${state.profile ? '、現況' : ''}。`));
  } catch (e) {
    $('out').replaceChildren(msg('error', e.message));
  }
}

// ---- 初始化 ----
for (const [id, t] of Object.entries(CODE_TABLES)) $('f-codes').append(el('option', { value: id }, t.title));
addPeriodRow({ label: '第一次段考前' });
addPeriodRow({ label: '第二次段考前' });
addPeriodRow({ label: '期末' });
$('pick-blank').addEventListener('change', (e) => e.target.files[0] && onBlank(e.target.files[0]));
$('add-period').addEventListener('click', () => addPeriodRow());
$('copy-goal-prompt').addEventListener('click', () => copyText(goalPrompt(), 'copy-goal-status'));
document.querySelector('details').addEventListener('toggle', goalPrompt);
$('add-goals').addEventListener('click', addGoals);
$('copy-profile-prompt').addEventListener('click', () => copyText(profilePrompt(), 'copy-profile-status'));
$('add-profile').addEventListener('click', addProfile);
$('make-docx').addEventListener('click', makeDocx);
$('make-draft').addEventListener('click', makeDraft);
$('save-json').addEventListener('click', saveJson);
$('pick-data').addEventListener('change', (e) => e.target.files[0] && loadJson(e.target.files[0]));
$('f-codes').addEventListener('change', renderGoals);

window.__fill = { state, onBlank, addGoals, makeDocx, currentData };
