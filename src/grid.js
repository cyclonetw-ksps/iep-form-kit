// 把 w:tbl 換算成「格線座標」：處理 gridSpan（左右合併）與 vMerge（上下合併）。
import { kids, kid, wattr, textOf, all, W_NS } from './ooxml.js';

/** 文件本體的頂層表格（依文件順序，不含表格裡的巢狀表格）。 */
export function bodyTables(doc) {
  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  return kids(body, 'tbl');
}

export function cellInfo(tc) {
  const tcPr = kid(tc, 'tcPr');
  const gs = tcPr && kid(tcPr, 'gridSpan');
  const vm = tcPr && kid(tcPr, 'vMerge');
  return {
    span: (gs && Number(wattr(gs, 'val'))) || 1,
    vMerge: vm ? (wattr(vm, 'val') === 'restart' ? 'restart' : 'continue') : null,
  };
}

/**
 * 回傳 [{ tr, cells: [{ tc, row, col, span, vMerge, index }] }]。
 * col 是格線欄號（考慮 gridBefore 與 gridSpan），index 是該列第幾個 w:tc。
 */
export function tableGrid(tbl) {
  return kids(tbl, 'tr').map((tr, row) => {
    let col = 0;
    const trPr = kid(tr, 'trPr');
    const gb = trPr && kid(trPr, 'gridBefore');
    if (gb) col += Number(wattr(gb, 'val')) || 0;
    const cells = kids(tr, 'tc').map((tc, index) => {
      const { span, vMerge } = cellInfo(tc);
      const c = { tc, row, col, span, vMerge, index };
      col += span;
      return c;
    });
    return { tr, cells };
  });
}

export function cellAt(grid, row, col) {
  const r = grid[row];
  if (!r) return null;
  return r.cells.find((c) => c.col <= col && col < c.col + c.span) ?? null;
}

/** vMerge 接續格往上找到起始格的文字。 */
export function visibleText(grid, row, col) {
  for (let r = row; r >= 0; r -= 1) {
    const c = cellAt(grid, r, col);
    if (!c) return '';
    if (c.vMerge !== 'continue') return textOf(c.tc);
  }
  return '';
}

export function gridWidth(grid) {
  let w = 0;
  for (const r of grid) for (const c of r.cells) w = Math.max(w, c.col + c.span);
  return w;
}

/** 表格結構指紋：每列每格的 gridSpan 與 vMerge，用來比對輸出有沒有動到表格。 */
export function tableSignature(tbl) {
  return tableGrid(tbl).map((r) => r.cells.map((c) => `${c.span}${c.vMerge ? c.vMerge[0] : ''}`).join(','));
}

export { all };
