import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillDocx, detectDocx } from '../src/index.js';
import { readFixture, sampleData, snapshot } from './helpers.js';
import { kids, all, textOf, wattr } from '../src/ooxml.js';
import { cellAt } from '../src/grid.js';

const GOAL_T = 14;

function oneTable(data, n) {
  const d = structuredClone(data);
  d.goalTables = [d.goalTables[0]];
  d.goalTables[0].semesterGoals = d.goalTables[0].semesterGoals.slice(0, n);
  return d;
}

function bottomBorder(tr) {
  return kids(tr, 'tc').map((tc) => {
    const b = tc.getElementsByTagNameNS(tc.namespaceURI, 'bottom')[0];
    return b ? `${wattr(b, 'val')}:${wattr(b, 'sz')}` : '-';
  });
}

for (const key of ['a', 'b']) {
  test(`空白表 ${key}：單一領域填寫，表格數與非目標表結構不變`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const { bytes, report } = await fillDocx(src, oneTable(sampleData(), 3));
    assert.deepEqual(report.unmatched, []);
    const after = await snapshot(bytes);
    assert.equal(after.tables.length, before.tables.length);
    before.signatures.forEach((sig, i) => {
      if (i !== GOAL_T) assert.deepEqual(after.signatures[i], sig, `表 ${i} 結構變了`);
    });
  });

  test(`空白表 ${key}：新文字沿用原格子的字型`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const { bytes } = await fillDocx(src, oneTable(sampleData(), 3));
    const after = await snapshot(bytes);
    const fontOf = (tc) => {
      const r = all(tc, 'rFonts')[0];
      return r ? wattr(r, 'eastAsia') ?? wattr(r, 'ascii') : null;
    };
    // 目標格：原本沒有文字，字型取自段落標記
    const goalCell = cellAt(after.grid(GOAL_T), 5, 1).tc;
    const origGoal = cellAt(before.grid(GOAL_T), 5, 1).tc;
    const pPrFont = all(origGoal, 'rFonts')[0];
    assert.equal(textOf(goalCell), '能在提示下認讀第一課生字。');
    if (pPrFont) assert.equal(fontOf(goalCell), fontOf(origGoal));
    // 現況補充說明：新段落字型等於「補充說明」段落的字型
    const descAfter = cellAt(after.grid(6), 6, 1).tc;
    const p = kids(descAfter, 'p').find((x) => textOf(x).startsWith('1. 115年9月10日'));
    assert.ok(p, '補充說明沒寫進去');
    const marker = kids(descAfter, 'p').find((x) => textOf(x).includes('補充說明'));
    assert.equal(fontOf(p), fontOf(marker));
  });

  test(`空白表 ${key}：目標比範本多時增加列組並保留表尾框線`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const data = oneTable(sampleData(), 10);
    const { bytes } = await fillDocx(src, data);
    const after = await snapshot(bytes);
    const rowsB = before.rowCounts[GOAL_T];
    assert.equal(after.rowCounts[GOAL_T], rowsB + 2);
    const lastB = kids(before.tables[GOAL_T], 'tr').at(-1);
    const lastA = kids(after.tables[GOAL_T], 'tr').at(-1);
    assert.deepEqual(bottomBorder(lastA), bottomBorder(lastB));
    const d = await detectDocx(bytes);
    assert.equal(d.goalTables[0].slots, 10);
    assert.equal(textOf(cellAt(after.grid(GOAL_T), 5 + 9 * 2, 1).tc), '能認讀第四課生字。');
  });

  test(`空白表 ${key}：目標比範本少時減少列組並保留表尾框線`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const { bytes } = await fillDocx(src, oneTable(sampleData(), 3));
    const after = await snapshot(bytes);
    assert.equal(after.rowCounts[GOAL_T], 5 + 3 * 2);
    const lastB = kids(before.tables[GOAL_T], 'tr').at(-1);
    const lastA = kids(after.tables[GOAL_T], 'tr').at(-1);
    assert.deepEqual(bottomBorder(lastA), bottomBorder(lastB));
  });

  test(`空白表 ${key}：原表題幹文字全部保留`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const { bytes } = await fillDocx(src, sampleData());
    const after = await snapshot(bytes);
    for (const i of [6, 7]) {
      const grid = before.grid(i);
      for (const row of grid) {
        for (const c of row.cells) {
          // 原格每一段（方框不論勾不勾）都要依序出現在輸出格裡
          const norm = (p) => textOf(p).replace(/[□○■●]/g, '□').replace(/\s/g, '');
          const orig = kids(c.tc, 'p').map(norm).filter(Boolean);
          const now = kids(cellAt(after.grid(i), c.row, c.col).tc, 'p').map(norm);
          let j = 0;
          for (const para of orig) {
            while (j < now.length && now[j] !== para) j += 1;
            assert.ok(j < now.length, `表${i} r${c.row}c${c.col} 題幹被改：${para.slice(0, 20)}`);
            j += 1;
          }
        }
      }
    }
    // 目標表的表頭與說明文字仍在
    assert.ok(after.text(GOAL_T).includes('對應學年目標'));
    assert.ok(after.allText.includes('評量支持：I：獨立完成'));
  });

  test(`空白表 ${key}：勾選只把指定選項的方框塗黑`, async () => {
    const src = readFixture(key);
    const { bytes } = await fillDocx(src, sampleData());
    const after = await snapshot(bytes);
    const strengths = textOf(cellAt(after.grid(7), 2, 0).tc);
    assert.match(strengths, /■生活管理/);
    assert.match(strengths, /■溝通能力/);
    assert.match(strengths, /□認知能力/);
    const needs = textOf(cellAt(after.grid(6), 7, 2).tc);
    assert.match(needs, /■個人顯著弱勢/);
    assert.match(needs, /□個人優勢能力/);
  });

  test(`空白表 ${key}：兩個領域會複製第二張目標表`, async () => {
    const src = readFixture(key);
    const before = await snapshot(src);
    const { bytes, report } = await fillDocx(src, sampleData());
    assert.deepEqual(report.unmatched, []);
    const after = await snapshot(bytes);
    assert.equal(after.tables.length, before.tables.length + 1);
    const d = await detectDocx(bytes);
    assert.equal(d.goalTables.length, 2);
    assert.match(after.text(GOAL_T + 1), /數學領域/);
    assert.match(after.text(GOAL_T + 1), /教學者：T2/);
    // 兩張表之間有段落隔開
    const next = after.tables[GOAL_T].nextSibling;
    assert.equal(next.localName, 'p');
  });
}

test('資料指到偵測不到的欄位時丟出 unmatched，不給檔案', async () => {
  const data = sampleData();
  data.profile.items['不存在的項目'] = { supplement: '測試' };
  await assert.rejects(fillDocx(readFixture('a'), data), (e) => {
    assert.equal(e.code, 'unmatched');
    assert.ok(e.report.unmatched.some((u) => u.field.includes('不存在的項目')));
    return true;
  });
});

test('partial 模式仍輸出檔案並在報告列出未對應欄位', async () => {
  const data = sampleData();
  data.profile.items['不存在的項目'] = { supplement: '測試' };
  const { bytes, report } = await fillDocx(readFixture('a'), data, { partial: true });
  assert.ok(bytes.length > 1000);
  assert.equal(report.unmatched.length, 1);
});

test('資料格式不對時回報 bad-data', async () => {
  await assert.rejects(fillDocx(readFixture('a'), { goalTables: [] }), (e) => e.code === 'bad-data');
});

test('沒有指定的檔案部分（頁首、樣式）原封不動', async () => {
  const JSZip = (await import('jszip')).default;
  const src = readFixture('a');
  const { bytes } = await fillDocx(src, sampleData());
  const [z1, z2] = await Promise.all([JSZip.loadAsync(src), JSZip.loadAsync(bytes)]);
  for (const name of Object.keys(z1.files)) {
    if (name === 'word/document.xml' || z1.files[name].dir) continue;
    const [x, y] = await Promise.all([z1.file(name).async('uint8array'), z2.file(name).async('uint8array')]);
    assert.deepEqual(Buffer.from(y), Buffer.from(x), `${name} 被改`);
  }
});

test('現況表沒有需求評估欄時，回報清楚的原因', async () => {
  const { loadDocx, saveDocx } = await import('../src/package.js');
  const { detectFields } = await import('../src/detect.js');
  const { bodyTables, tableGrid } = await import('../src/grid.js');
  const { setCellText } = await import('../src/text.js');
  // 把空白表 a 現況表的需求欄表頭改掉，模擬沒有需求欄的縣市表（例：南投普通班表）
  const pkg = await loadDocx(readFixture('a'));
  const det = detectFields(pkg.doc);
  const grid = tableGrid(bodyTables(pkg.doc)[det.profile.items[0].description.table]);
  let renamed = 0;
  for (const row of grid.slice(0, 4)) {
    for (const c of row.cells) {
      const t = textOf(c.tc).replace(/\s+/g, '');
      if (c.tc && t.length < 20 && /需求評估|支持策略/.test(t)) {
        setCellText(c.tc, '備註');
        renamed += 1;
      }
    }
  }
  assert.ok(renamed > 0, '沒找到需求欄表頭');
  const bytes = await saveDocx(pkg);
  const name = det.profile.items[0].name;
  assert.equal(detectFields((await loadDocx(bytes)).doc).profile.items[0].needs, null);
  const data = { schema: 'iep-form-kit/fill@1', profile: { items: { [name]: { needsCheck: ['任一選項'], needsText: '需要提示' } } } };
  const { report } = await fillDocx(bytes, data, { partial: true });
  assert.deepEqual(report.unmatched.map((u) => u.reason), ['這張表沒有需求評估欄', '這張表沒有需求評估欄']);
});
