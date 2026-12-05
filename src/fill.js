// 填寫：依偵測結果把資料寫進原表格子。不重畫表格，目標列只做「複製既有列組／刪除列組」。
import { kids, wEl, insertAfter, squash, textOf, IepFormError } from './ooxml.js';
import { bodyTables, tableGrid, cellAt } from './grid.js';
import { detectFields, detectGoalTable } from './detect.js';
import { setCellText, appendToLabel, insertParagraphs, check } from './text.js';
import { loadDocx, saveDocx } from './package.js';

export const FILL_SCHEMA = 'iep-form-kit/fill@1';

const norm = (s) => squash(s).replace(/[／/]/g, '/');

function tcAt(tables, at) {
  if (!at) return null;
  const grid = tableGrid(tables[at.table]);
  return cellAt(grid, at.row, at.col)?.tc ?? null;
}

function buildTitle(entry) {
  if (entry.title) return entry.title;
  if (!entry.domain) return null;
  const sem = entry.semester ?? '';
  return `${entry.schoolYear ?? ''}學年度 第${sem}學期，${entry.domain}領域，融入（${entry.integrated || '　　　　'}）`;
}

function fillProfile(tables, detected, profile, out) {
  const { unmatched, filled } = out;
  const items = profile.items ?? {};
  for (const [name, item] of Object.entries(items)) {
    const hit = detected.items.find((i) => norm(i.name) === norm(name) || norm(i.name).includes(norm(name)));
    if (!hit) {
      unmatched.push({ field: `profile.items.${name}`, reason: '表上找不到這個項目' });
      continue;
    }
    const desc = tcAt(tables, hit.description);
    const needs = tcAt(tables, hit.needs);
    for (const spec of item.check ?? []) {
      const r = desc ? check(desc, spec) : 'not-found';
      if (r === 'ok') filled.push(`profile.items.${name}.check:${spec}`);
      else unmatched.push({ field: `profile.items.${name}.check`, value: spec, reason: r === 'ambiguous' ? '選項出現不只一次，請寫成「前文>選項」' : '找不到這個選項' });
    }
    if (item.supplement) {
      if (desc) {
        insertParagraphs(desc, item.supplement, { marker: '補充說明' });
        filled.push(`profile.items.${name}.supplement`);
      } else unmatched.push({ field: `profile.items.${name}.supplement`, reason: '找不到現況描述格' });
    }
    for (const spec of item.needsCheck ?? []) {
      if (!needs) {
        // 有些縣市（例：南投普通班表）的現況表沒有需求評估欄
        unmatched.push({ field: `profile.items.${name}.needsCheck`, value: spec, reason: '這張表沒有需求評估欄' });
        continue;
      }
      const r = check(needs, spec);
      if (r === 'ok') filled.push(`profile.items.${name}.needsCheck:${spec}`);
      else unmatched.push({ field: `profile.items.${name}.needsCheck`, value: spec, reason: r === 'ambiguous' ? '選項出現不只一次' : '找不到這個選項' });
    }
    if (item.needsText) {
      if (needs) {
        insertParagraphs(needs, item.needsText);
        filled.push(`profile.items.${name}.needsText`);
      } else unmatched.push({ field: `profile.items.${name}.needsText`, reason: '這張表沒有需求評估欄' });
    }
  }

  for (const side of ['strengths', 'weaknesses']) {
    const labels = profile[side] ?? [];
    const note = profile[`${side}Note`];
    if (!labels.length && !note) continue;
    const tc = tcAt(tables, detected[side]);
    if (!tc) {
      unmatched.push({ field: `profile.${side}`, reason: '表上找不到優勢／弱勢勾選格' });
      continue;
    }
    for (const spec of labels) {
      const r = check(tc, spec);
      if (r === 'ok') filled.push(`profile.${side}:${spec}`);
      else unmatched.push({ field: `profile.${side}`, value: spec, reason: r === 'ambiguous' ? '選項出現不只一次，請寫成「前文>選項」' : '找不到這個選項' });
    }
    if (note) {
      insertParagraphs(tc, note, { marker: '說明' });
      filled.push(`profile.${side}Note`);
    }
  }

  if (profile.impact) {
    const tc = tcAt(tables, detected.impact);
    if (tc) {
      insertParagraphs(tc, profile.impact, { marker: '說明' });
      filled.push('profile.impact');
    } else unmatched.push({ field: 'profile.impact', reason: '表上找不到「對普通班適應的影響」欄位' });
  }
}

/** 調整目標列組數量：多了複製第一組插在最後一組前；少了從倒數第二組往前刪（最後一組帶表尾框線）。 */
function resizeGoalRows(tbl, info, count) {
  const rows = kids(tbl, 'tr');
  const unit = info.rowsPerGoal;
  const group = (k) => rows.slice(info.firstGoalRow + k * unit, info.firstGoalRow + (k + 1) * unit);
  const want = Math.max(count, 1);
  if (want > info.slots) {
    const proto = group(0).map((tr) => tr.cloneNode(true));
    const before = group(info.slots - 1)[0];
    for (let i = info.slots; i < want; i += 1) {
      for (const tr of proto) tbl.insertBefore(tr.cloneNode(true), before);
    }
  } else if (want < info.slots) {
    for (let k = info.slots - 2; k >= want - 1; k -= 1) {
      for (const tr of group(k)) tbl.removeChild(tr);
    }
  }
}

function fillGoalTable(tbl, entry, out, label) {
  const { unmatched, filled } = out;
  let info = detectGoalTable(tableGrid(tbl), -1);
  const goals = entry.semesterGoals ?? [];
  resizeGoalRows(tbl, info, goals.length);
  const grid = tableGrid(tbl);
  info = detectGoalTable(grid, -1);
  const roleCols = {};
  for (const f of info.fields) (roleCols[f.key] ??= []).push(f.col);

  const put = (row, key, value, i = 0) => {
    if (value == null || value === '') return;
    const col = roleCols[key]?.[i];
    const c = col == null ? null : cellAt(grid, row, col);
    if (!c) {
      unmatched.push({ field: `${label}.${key}`, value, reason: '表上找不到這個欄位' });
      return;
    }
    setCellText(c.tc, String(value));
  };

  goals.forEach((g, k) => {
    const top = info.firstGoalRow + k * info.rowsPerGoal;
    put(top, 'annual', g.annual);
    put(top, 'goal', g.goal);
    put(top, 'span', g.span);
    put(top, 'method', g.method);
    put(top, 'support', g.support);
    put(top, 'standard', g.standard);
    put(top, 'decision', g.decision);
    put(top, 'note', g.note);
    (g.dates ?? []).forEach((d, i) => put(top, 'dates', d, i));
    if (info.rowsPerGoal > 1) (g.results ?? []).forEach((v, i) => put(top + 1, 'dates', v, i));
  });
  if (goals.length) filled.push(`${label}.semesterGoals(${goals.length})`);

  const at = (loc) => (loc ? cellAt(grid, loc.row, loc.col)?.tc : null);
  const title = buildTitle(entry);
  if (title) {
    const tc = at(info.title);
    if (tc) {
      setCellText(tc, title);
      filled.push(`${label}.title`);
    } else unmatched.push({ field: `${label}.title`, reason: '找不到標題列' });
  }
  for (const key of ['student', 'class', 'teacher']) {
    if (!entry[key]) continue;
    const tc = at(info[key]);
    if (tc && appendToLabel(tc, info[key].labelText ?? '：', entry[key])) filled.push(`${label}.${key}`);
    else unmatched.push({ field: `${label}.${key}`, reason: '找不到這個標籤' });
  }
  if (entry.annualGoals?.length) {
    const tc = at(info.annualGoals);
    const text = entry.annualGoals
      .map((g, i) => `${i + 1}. ${String(g).replace(/^\s*\d+\s*[.．、]\s*/, '')}`)
      .join('\n');
    if (tc) {
      setCellText(tc, text);
      filled.push(`${label}.annualGoals`);
    } else unmatched.push({ field: `${label}.annualGoals`, reason: '找不到學年目標列' });
  }
}

/** 讀 docx、填資料、回傳 { bytes, report }。有未對應欄位且沒開 partial 時丟出 IepFormError('unmatched')。 */
export async function fillDocx(bytes, data, { partial = false } = {}) {
  if (!data || data.schema !== FILL_SCHEMA) {
    throw new IepFormError('bad-data', `資料格式要是 ${FILL_SCHEMA}`);
  }
  const pkg = await loadDocx(bytes);
  const detected = detectFields(pkg.doc);
  const out = { filled: [], unmatched: [] };
  const tables = bodyTables(pkg.doc);

  // 先填現況（不動表格結構，座標還有效），再處理會增減列與複製表格的目標表。
  if (data.profile) fillProfile(tables, detected.profile, data.profile, out);

  const entries = data.goalTables ?? [];
  if (entries.length) {
    if (!detected.goalTables.length) {
      out.unmatched.push({ field: 'goalTables', reason: '這份表找不到學年／學期目標表' });
    } else {
      const templates = detected.goalTables.map((g) => tables[g.table]);
      const pristine = templates[templates.length - 1].cloneNode(true);
      const targets = [...templates];
      let last = templates[templates.length - 1];
      while (targets.length < entries.length) {
        // 兩張表之間要隔一個空段落，否則 Word 會把它們併成一張
        const gap = wEl(pkg.doc, 'p');
        insertAfter(gap, last);
        const copy = pristine.cloneNode(true);
        insertAfter(copy, gap);
        targets.push(copy);
        last = copy;
      }
      entries.forEach((entry, i) => fillGoalTable(targets[i], entry, out, `goalTables[${i}]`));
    }
  }

  const report = { schema: 'iep-form-kit/fill-report@1', detected, ...out };
  if (out.unmatched.length && !partial) {
    const err = new IepFormError('unmatched', `有 ${out.unmatched.length} 個欄位對不上，未輸出檔案`);
    err.report = report;
    throw err;
  }
  return { bytes: await saveDocx(pkg), report };
}

export async function detectDocx(bytes) {
  const pkg = await loadDocx(bytes);
  return detectFields(pkg.doc);
}

export { textOf };
