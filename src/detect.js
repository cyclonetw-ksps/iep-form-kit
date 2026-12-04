// 偵測：依表頭與標籤文字找出目標表與現況欄位的位置，不靠固定座標，換縣市也能用。
import { textOf, squash } from './ooxml.js';
import { bodyTables, tableGrid, cellAt, visibleText, gridWidth } from './grid.js';

// 目標表的欄位角色：依序比對，先對中的為準（評量日期要排在起訖之前）。
export const GOAL_ROLES = [
  { key: 'annual', name: '對應學年目標', re: /對應.*學年|學年目標/ },
  { key: 'goal', name: '學期教育目標', re: /學期.*目標|短期目標/ },
  { key: 'dates', name: '評量日期／結果', re: /評量日期|日期.*結果|評量結果/ },
  { key: 'span', name: '起訖日期', re: /起訖|起迄|起止/ },
  { key: 'method', name: '評量方式', re: /方式/ },
  { key: 'support', name: '評量支持', re: /支持|協助/ },
  { key: 'standard', name: '評量標準', re: /標準/ },
  { key: 'decision', name: '教學決定', re: /教學決定|決定/ },
  { key: 'note', name: '備註', re: /備註/ },
];

const GOAL_HEADER = /學期.*目標|短期目標/;

function rowText(row) {
  return row.cells.map((c) => squash(textOf(c.tc))).join('|');
}

const colon = (t) => t.match(/[：:]/)?.[0] ?? '：';

function loc(table, row, col, label) {
  return { table, row, col, label: squash(label).slice(0, 60) };
}

export function detectGoalTable(grid, tableIndex) {
  const headerRow = grid.findIndex((r) => r.cells.some((c) => GOAL_HEADER.test(squash(textOf(c.tc)))));
  if (headerRow < 0) return null;
  const hdr = rowText(grid[headerRow]);
  const next = grid[headerRow + 1];
  // 表頭第二列：有「方式／支持／標準」這類子標題，或大多是上下合併的接續格
  const subHeader =
    next &&
    (/方式|支持|標準/.test(rowText(next)) ||
      next.cells.filter((c) => c.vMerge === 'continue').length >= next.cells.length / 2);
  if (!/評量|方式|標準/.test(hdr + (subHeader ? rowText(next) : ''))) return null;
  const headerRows = subHeader ? [headerRow, headerRow + 1] : [headerRow];
  const width = gridWidth(grid);
  const lastHeader = headerRows[headerRows.length - 1];
  const firstGoalRow = lastHeader + 1;
  if (!grid[firstGoalRow]) return null;

  // 每個格線欄的表頭文字 → 角色
  const roleCols = new Map();
  for (let col = 0; col < width; col += 1) {
    const label = headerRows.map((r) => squash(visibleText(grid, r, col))).filter(Boolean);
    const joined = [...new Set(label)].join('');
    const role = GOAL_ROLES.find((r) => r.re.test(joined));
    if (!role) continue;
    const c = cellAt(grid, firstGoalRow, col);
    if (!c) continue;
    const list = roleCols.get(role.key) ?? [];
    if (!list.some((x) => x.index === c.index)) list.push({ index: c.index, col: c.col, label: joined });
    roleCols.set(role.key, list);
  }
  if (!roleCols.has('goal')) return null;

  // 每個目標佔幾列：學期目標格是 vMerge restart 時，往下數接續格
  const goalCol = roleCols.get('goal')[0].col;
  let rowsPerGoal = 1;
  const start = cellAt(grid, firstGoalRow, goalCol);
  if (start && start.vMerge === 'restart') {
    while (cellAt(grid, firstGoalRow + rowsPerGoal, goalCol)?.vMerge === 'continue') rowsPerGoal += 1;
  }
  // 只數結構跟第一組一樣的列組，表尾若還有說明或簽名列不算進去
  const shape = (r) => grid[r]?.cells.map((c) => `${c.span}${c.vMerge ? c.vMerge[0] : ''}`).join(',');
  const groupShape = (k) => Array.from({ length: rowsPerGoal }, (_, i) => shape(firstGoalRow + k * rowsPerGoal + i)).join('|');
  const first = groupShape(0);
  let slots = 1;
  while (firstGoalRow + (slots + 1) * rowsPerGoal <= grid.length && groupShape(slots) === first) slots += 1;
  const trailingRows = grid.length - (firstGoalRow + slots * rowsPerGoal);

  const fields = [];
  for (const role of GOAL_ROLES) {
    for (const c of roleCols.get(role.key) ?? []) {
      fields.push({ key: role.key, name: role.name, ...loc(tableIndex, firstGoalRow, c.col, c.label), cellIndex: c.index });
    }
  }

  // 表頭以上的列：標題、學生／班級／教學者、學年目標
  const extra = {};
  for (let r = 0; r < headerRow; r += 1) {
    for (const c of grid[r].cells) {
      const t = squash(textOf(c.tc));
      if (!extra.title && /學期/.test(t) && /領域/.test(t)) extra.title = loc(tableIndex, r, c.col, t);
      else if (/^學生[：:]/.test(t)) extra.student = { ...loc(tableIndex, r, c.col, t), labelText: colon(t) };
      else if (/^班級[：:]/.test(t)) extra.class = { ...loc(tableIndex, r, c.col, t), labelText: colon(t) };
      else if (/^(教學者|任課教師|教師)[：:]/.test(t)) extra.teacher = { ...loc(tableIndex, r, c.col, t), labelText: colon(t) };
      else if (!extra.annualGoals && (/^1[.．、]/.test(t) || /^學年(教育)?目標/.test(t))) extra.annualGoals = loc(tableIndex, r, c.col, t);
    }
  }

  const missing = GOAL_ROLES.filter((r) => !roleCols.has(r.key)).map((r) => r.key);
  return { table: tableIndex, headerRows, firstGoalRow, rowsPerGoal, slots, trailingRows, fields, ...extra, missing };
}

// 現況表：表頭有「現況」，第一欄是項目名稱。
function detectProfileTable(grid, tableIndex) {
  for (let hr = 0; hr < Math.min(grid.length, 3); hr += 1) {
    const cells = grid[hr].cells.map((c) => ({ c, t: squash(textOf(c.tc)) }));
    const desc = cells.find((x) => /現況/.test(x.t));
    if (!desc || desc.c.col === 0) continue;
    const needs = cells.find((x) => x !== desc && /需求|支持策略/.test(x.t));
    const items = [];
    for (let r = hr + 1; r < grid.length; r += 1) {
      const first = grid[r].cells[0];
      if (!first || first.vMerge === 'continue' || first.col !== 0) continue;
      const name = squash(textOf(first.tc));
      if (!name || name.length > 12) continue;
      const d = cellAt(grid, r, desc.c.col);
      const n = needs ? cellAt(grid, r, needs.c.col) : null;
      items.push({
        name,
        description: d ? loc(tableIndex, r, d.col, desc.t) : null,
        needs: n ? loc(tableIndex, r, n.col, needs.t) : null,
      });
    }
    if (items.length) return items;
  }
  return null;
}

function findCellRe(grid, tableIndex, re) {
  for (let r = 0; r < grid.length; r += 1) {
    for (const c of grid[r].cells) {
      const t = squash(textOf(c.tc));
      if (re.test(t)) return { r, c, t, loc: loc(tableIndex, r, c.col, t) };
    }
  }
  return null;
}

/** 回傳偵測報告。 */
export function detectFields(doc) {
  const tables = bodyTables(doc);
  const goalTables = [];
  const profile = { items: [], strengths: null, weaknesses: null, impact: null };

  tables.forEach((tbl, ti) => {
    const grid = tableGrid(tbl);
    const goal = detectGoalTable(grid, ti);
    if (goal) {
      goalTables.push(goal);
      return;
    }
    if (!profile.items.length) {
      const items = detectProfileTable(grid, ti);
      if (items) profile.items = items;
    }
    // 優勢／弱勢：一列有「優勢能力」「弱勢能力」標題，下一列是勾選格
    if (!profile.strengths) {
      const head = findCellRe(grid, ti, /^優勢(能力)?$/);
      if (head) {
        const row = grid[head.r];
        const weakHead = row.cells.find((c) => /^弱勢(能力)?$/.test(squash(textOf(c.tc))));
        const s = cellAt(grid, head.r + 1, head.c.col);
        const w = weakHead && cellAt(grid, head.r + 1, weakHead.col);
        if (s) profile.strengths = loc(ti, head.r + 1, s.col, '優勢能力');
        if (w) profile.weaknesses = loc(ti, head.r + 1, w.col, '弱勢能力');
      }
    }
    // 普通班適應影響：標題格下一列若是「說明：」則寫在下一列，否則寫在標題格
    if (!profile.impact) {
      const head = findCellRe(grid, ti, /(普通班|融合).*(適應|學習).*影響|影響.*(普通班|融合)/);
      if (head) {
        const below = cellAt(grid, head.r + 1, head.c.col);
        const useBelow = below && /^說明/.test(squash(textOf(below.tc)));
        profile.impact = useBelow
          ? loc(ti, head.r + 1, below.col, squash(textOf(below.tc)))
          : head.loc;
      }
    }
  });

  const missing = [];
  if (!goalTables.length) missing.push('goalTable');
  if (!profile.items.length) missing.push('profile.items');
  if (!profile.strengths) missing.push('profile.strengths');
  if (!profile.weaknesses) missing.push('profile.weaknesses');
  if (!profile.impact) missing.push('profile.impact');

  return { schema: 'iep-form-kit/detect@1', tableCount: tables.length, goalTables, profile, missing };
}
