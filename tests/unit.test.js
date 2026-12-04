import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { tableGrid, cellAt, visibleText } from '../src/grid.js';
import { check } from '../src/text.js';
import { all, textOf, W_NS } from '../src/ooxml.js';

const wrap = (inner) =>
  new DOMParser().parseFromString(`<w:document xmlns:w="${W_NS}"><w:body>${inner}</w:body></w:document>`, 'text/xml');
const tc = (text, pr = '') => `<w:tc>${pr ? `<w:tcPr>${pr}</w:tcPr>` : ''}<w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

test('grid：gridBefore、gridSpan、vMerge 換算成格線欄號', () => {
  const doc = wrap(`<w:tbl>
    <w:tr>${tc('A', '<w:vMerge w:val="restart"/>')}${tc('B', '<w:gridSpan w:val="2"/>')}${tc('C')}</w:tr>
    <w:tr><w:trPr><w:gridBefore w:val="0"/></w:trPr>${tc('', '<w:vMerge/>')}${tc('x')}${tc('y')}${tc('z')}</w:tr>
    <w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${tc('q', '<w:gridSpan w:val="3"/>')}</w:tr>
  </w:tbl>`);
  const grid = tableGrid(all(doc, 'tbl')[0]);
  assert.deepEqual(grid[0].cells.map((c) => c.col), [0, 1, 3]);
  assert.equal(cellAt(grid, 0, 2).index, 1);
  assert.equal(grid[1].cells[0].vMerge, 'continue');
  assert.equal(visibleText(grid, 1, 0), 'A');
  assert.equal(cellAt(grid, 2, 0), null);
  assert.equal(textOf(cellAt(grid, 2, 3).tc), 'q');
});

const cell = (paras) =>
  wrap(`<w:tbl><w:tr><w:tc>${paras.map((runs) => `<w:p>${runs.map((t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`).join('')}</w:p>`).join('')}</w:tc></w:tr></w:tbl>`);

test('check：方框與選項被拆在不同 run 也勾得到', () => {
  const doc = cell([['□', '無  ', '□有', '聲書']]);
  const c = all(doc, 'tc')[0];
  assert.equal(check(c, '有聲書'), 'ok');
  assert.equal(textOf(c), '□無  ■有聲書');
});

test('check：前文>選項只勾前文之後的第一個', () => {
  const doc = cell([['飲食：□能獨立完成 □須協助'], ['穿衣：□能獨立完成 □須協助']]);
  const c = all(doc, 'tc')[0];
  assert.equal(check(c, '能獨立完成'), 'ambiguous');
  assert.equal(check(c, '穿衣：>能獨立完成'), 'ok');
  assert.equal(textOf(c), '飲食：□能獨立完成 □須協助穿衣：■能獨立完成 □須協助');
});

test('check：選項含 > 時只以第一個 > 切前文', () => {
  const doc = cell([['分數：□A>B □其他']]);
  assert.equal(check(all(doc, 'tc')[0], '分數>A>B'), 'ok');
});

test('check：方框在段尾、選項在下一段開頭時不誤配', () => {
  const doc = cell([['說明□'], ['其他']]);
  assert.equal(check(all(doc, 'tc')[0], '其他'), 'not-found');
});

test('目標表：列組後面的說明列不算列組', async () => {
  const { detectGoalTable } = await import('../src/detect.js');
  const goalRow = `<w:tr>${tc('')}${tc('')}${tc('')}${tc('')}</w:tr>`;
  const doc = wrap(`<w:tbl>
    <w:tr>${tc('對應學年目標')}${tc('學期教育目標')}${tc('評量方式')}${tc('評量標準')}</w:tr>
    ${goalRow}${goalRow}${goalRow}
    <w:tr>${tc('說明：評量方式代碼', '<w:gridSpan w:val="4"/>')}</w:tr>
  </w:tbl>`);
  const info = detectGoalTable(tableGrid(all(doc, 'tbl')[0]), 0);
  assert.equal(info.firstGoalRow, 1);
  assert.equal(info.rowsPerGoal, 1);
  assert.equal(info.slots, 3);
  assert.equal(info.trailingRows, 1);
});
