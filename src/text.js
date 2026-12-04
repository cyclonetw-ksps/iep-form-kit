// 儲存格內的文字操作：覆寫、在題幹後插段落、把 □／○ 勾成 ■／●。
// 原則：不改表格與樣式，只動 w:t 文字；新段落複製原段落的 pPr 與原文字的 rPr。
import { kids, kid, all, wEl, setT, insertAfter, textOf, W_NS } from './ooxml.js';

const CHECK = { '□': '■', '○': '●' };
const EMPHASIS = ['b', 'bCs', 'i', 'iCs', 'u', 'highlight', 'color', 'shd', 'vertAlign'];

function cloneRPr(rPr, { plain = false } = {}) {
  if (!rPr) return null;
  const copy = rPr.cloneNode(true);
  if (plain) {
    for (const name of EMPHASIS) for (const el of kids(copy, name)) copy.removeChild(el);
  }
  return copy;
}

/** 段落裡第一個有 rPr 的 run 的 rPr；沒有就用段落標記的 rPr。 */
export function paragraphRPr(p) {
  for (const r of kids(p, 'r')) {
    const rPr = kid(r, 'rPr');
    if (rPr) return rPr;
  }
  const pPr = kid(p, 'pPr');
  return (pPr && kid(pPr, 'rPr')) || null;
}

function makeParagraph(doc, templateP, text, { plain }) {
  const p = wEl(doc, 'p');
  const tplPPr = templateP && kid(templateP, 'pPr');
  if (tplPPr) {
    const pPr = tplPPr.cloneNode(true);
    for (const el of kids(pPr, 'numPr')) pPr.removeChild(el); // 不延續題幹的清單編號
    p.appendChild(pPr);
  }
  const r = wEl(doc, 'r');
  const rPr = cloneRPr(templateP && paragraphRPr(templateP), { plain });
  if (rPr) r.appendChild(rPr);
  const t = wEl(doc, 't');
  setT(t, text);
  r.appendChild(t);
  p.appendChild(r);
  return p;
}

function lines(text) {
  return String(text ?? '').split(/\r?\n/);
}

/** 整格覆寫成 text（可多行）。保留第一段的段落格式與第一個 run 的字型。 */
export function setCellText(tc, text) {
  const doc = tc.ownerDocument;
  const paras = kids(tc, 'p');
  const first = paras[0];
  const rPr = cloneRPr(paragraphRPr(first));
  for (const p of paras) tc.removeChild(p);
  const tcPr = kid(tc, 'tcPr');
  let anchor = tcPr;
  for (const line of lines(text)) {
    const p = wEl(doc, 'p');
    const pPr = kid(first, 'pPr');
    if (pPr) p.appendChild(pPr.cloneNode(true));
    if (line) {
      const r = wEl(doc, 'r');
      if (rPr) r.appendChild(rPr.cloneNode(true));
      const t = wEl(doc, 't');
      setT(t, line);
      r.appendChild(t);
      p.appendChild(r);
    }
    if (anchor) insertAfter(p, anchor);
    else tc.insertBefore(p, tc.firstChild);
    anchor = p;
  }
}

/** 在格內「標籤」後面接上文字（同一段），例如「學 生：」→「學 生：A生」。 */
export function appendToLabel(tc, label, value) {
  for (const p of kids(tc, 'p')) {
    if (!textOf(p).includes(label)) continue;
    const runs = kids(p, 'r').filter((r) => kid(r, 't'));
    const last = runs[runs.length - 1];
    const r = wEl(tc.ownerDocument, 'r');
    const rPr = cloneRPr(last && kid(last, 'rPr'), { plain: true });
    if (rPr) r.appendChild(rPr);
    const t = wEl(tc.ownerDocument, 't');
    setT(t, String(value));
    r.appendChild(t);
    if (last) insertAfter(r, last);
    else p.appendChild(r);
    return true;
  }
  return false;
}

/**
 * 保留題幹，在格內插入新段落。
 * marker 有給且找得到含 marker 的段落時，插在那一段之後；否則接在格子最後。
 */
export function insertParagraphs(tc, text, { marker } = {}) {
  const paras = kids(tc, 'p');
  let anchor = paras[paras.length - 1];
  if (marker) {
    const hit = paras.find((p) => textOf(p).includes(marker));
    if (hit) anchor = hit;
  }
  let ref = anchor;
  for (const line of lines(text)) {
    const p = makeParagraph(tc.ownerDocument, anchor, line, { plain: true });
    insertAfter(p, ref);
    ref = p;
  }
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 字與字之間容許空白（不跨段）。 */
function loose(s) {
  return [...s.replace(/[\s\u3000]+/g, '')].map(escapeRegExp).join('[ \\t\\u3000]*');
}

function ownParagraph(node) {
  for (let n = node.parentNode; n; n = n.parentNode) {
    if (n.nodeType === 1 && n.namespaceURI === W_NS && n.localName === 'p') return n;
  }
  return null;
}

/** 逐字對應：全格文字的第 i 個字在哪個 w:t、第幾個位置。段落之間放換行，避免跨段誤配。 */
function charMap(tc) {
  let full = '';
  const map = [];
  for (const p of all(tc, 'p')) {
    if (full) {
      full += '\n';
      map.push(null);
    }
    for (const t of all(p, 't')) {
      if (ownParagraph(t) !== p) continue; // 文字方塊裡的巢狀段落另算
      const s = t.textContent;
      for (let i = 0; i < s.length; i += 1) map.push([t, i]);
      full += s;
    }
  }
  return { full, map };
}

/**
 * 勾選選項。spec 可寫「選項」或「前文>選項」（例如「飲食>能獨立完成」，從「飲食」之後找第一個）。
 * 回傳 'ok' | 'not-found' | 'ambiguous'。
 */
export function check(tc, spec) {
  const cut = spec.indexOf('>');
  const [context, label] = cut >= 0 ? [spec.slice(0, cut), spec.slice(cut + 1)] : [null, spec];
  const { full, map } = charMap(tc);
  let from = 0;
  if (context) {
    // 前文與選項都忽略字與字之間的空白（表上常用空白排版）
    const m = new RegExp(loose(context.trim())).exec(full);
    if (!m) return 'not-found';
    from = m.index + m[0].length;
  }
  const re = new RegExp(`[□○■●][ \\t\\u3000]*${loose(label.trim())}`, 'g');
  re.lastIndex = from;
  const first = re.exec(full);
  if (!first) return 'not-found';
  if (!context) {
    const second = re.exec(full);
    if (second) return 'ambiguous';
  }
  const box = full[first.index];
  if (CHECK[box]) {
    const [t, i] = map[first.index];
    const s = t.textContent;
    setT(t, s.slice(0, i) + CHECK[box] + s.slice(i + 1));
  }
  return 'ok';
}

export { W_NS };
