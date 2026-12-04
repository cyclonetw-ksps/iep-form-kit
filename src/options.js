// 從空白表抽出現況欄位可勾選的選項（□／○ 後面的文字），給提示詞與檢查用。
// 同一格裡重複的選項（例：每個生活項目都有「能獨立完成」）改用「前文>選項」寫法，fill 的 check() 看得懂。
import { W_NS } from './ooxml.js';
import { bodyTables, tableGrid, cellAt } from './grid.js';
import { check } from './text.js';

const BOX = /[□○■●]/;

function ownParagraphTexts(tc) {
  const out = [];
  const walk = (el, current) => {
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      if (c.namespaceURI === W_NS && c.localName === 'p') {
        const parts = [];
        out.push(parts);
        walk(c, parts);
      } else if (c.namespaceURI === W_NS && c.localName === 't') {
        if (current) current.push(c.textContent);
      } else walk(c, current);
    }
  };
  walk(tc, null);
  return out.map((parts) => parts.join(''));
}

function cleanLabel(s) {
  let t = s.replace(/[\s　]+/g, ' ').trim();
  t = t.split(/[（(]/)[0].trim(); // 去掉括號說明
  t = t.replace(/[：:]\s*$/, '').trim();
  if (t.length > 24) t = t.slice(0, 24);
  return t;
}

/** 一格裡的選項清單（已處理重複）。 */
export function cellOptions(tc) {
  const raw = [];
  let heading = '';
  for (const text of ownParagraphTexts(tc)) {
    const firstBox = text.search(BOX);
    if (firstBox < 0) {
      const h = text.replace(/[\s　]+/g, '').trim();
      if (h && h.length <= 30) heading = h;
      continue;
    }
    const prefix = text.slice(0, firstBox).replace(/[\s　]+/g, '').trim();
    const context = prefix || heading;
    for (const m of text.matchAll(/[□○■●]([^□○■●]*)/g)) {
      const label = cleanLabel(m[1]);
      if (label) raw.push({ label, context });
    }
  }
  // 用 check() 本身驗證：會被判成重複的改寫成「前文>選項」，仍勾不到的就不列出
  const works = (spec) => check(tc.cloneNode(true), spec) === 'ok';
  const out = [];
  const seen = new Set();
  for (const o of raw) {
    let spec = o.label;
    if (!works(spec)) {
      spec = o.context ? `${o.context}>${o.label}` : null;
      if (!spec || !works(spec)) continue;
    }
    if (!seen.has(spec)) {
      seen.add(spec);
      out.push(spec);
    }
  }
  return out;
}

/** 依偵測報告列出每個現況項目（描述格、需求格）與優弱勢的可勾選項。 */
export function listProfileOptions(doc, profile) {
  const tables = bodyTables(doc);
  const tcAt = (loc) => (loc ? cellAt(tableGrid(tables[loc.table]), loc.row, loc.col)?.tc : null);
  const items = (profile?.items ?? []).map((item) => {
    const d = tcAt(item.description);
    const n = tcAt(item.needs);
    return { name: item.name, description: d ? cellOptions(d) : [], needs: n ? cellOptions(n) : [] };
  });
  const s = tcAt(profile?.strengths);
  return { items, strengths: s ? cellOptions(s) : [] };
}
