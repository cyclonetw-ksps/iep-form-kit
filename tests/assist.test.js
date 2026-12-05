import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { loadDocx } from '../src/package.js';
import { detectFields } from '../src/detect.js';
import { bodyTables, tableGrid, cellAt } from '../src/grid.js';
import { check } from '../src/text.js';
import { listProfileOptions } from '../src/options.js';
import { buildGoalPrompt, buildProfilePrompt, parseAiJson, toGoalTables } from '../src/prompt.js';
import { lintFillData, parseSpan, parseDate } from '../src/lint.js';
import { buildDraftDocx } from '../src/draft.js';
import { fillDocx, detectDocx } from '../src/index.js';
import { readFixture, sampleData } from './helpers.js';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const rules = JSON.parse(readFileSync(root('data/v1/rules.json'), 'utf8'));
const codes = JSON.parse(readFileSync(root('data/v1/codes/nantou-115.json'), 'utf8'));

for (const key of ['a', 'b']) {
  test(`空白表 ${key}：抽出的每個現況選項都能被勾選`, async () => {
    const { doc } = await loadDocx(readFixture(key));
    const det = detectFields(doc);
    const opts = listProfileOptions(doc, det.profile);
    assert.ok(opts.items.length >= 7);
    const tables = bodyTables(doc);
    const tcAt = (loc) => cellAt(tableGrid(tables[loc.table]), loc.row, loc.col).tc;
    let n = 0;
    for (const [i, item] of opts.items.entries()) {
      const src = det.profile.items[i];
      for (const spec of item.description) {
        assert.equal(check(tcAt(src.description).cloneNode(true), spec), 'ok', `${item.name}：${spec}`);
        n += 1;
      }
      for (const spec of item.needs) {
        assert.equal(check(tcAt(src.needs).cloneNode(true), spec), 'ok', `${item.name} 需求：${spec}`);
        n += 1;
      }
    }
    for (const spec of opts.strengths) assert.equal(check(tcAt(det.profile.strengths).cloneNode(true), spec), 'ok', spec);
    assert.ok(n > 300, `選項太少：${n}`);
  });
}

const INPUT = {
  studentCode: 'A生',
  grade: '國小三年級',
  schoolYear: '115',
  semester: '一',
  domain: '語文（國語文）',
  periods: [{ label: '第一次段考前', start: '115.09.01', end: '115.10.20', units: '第1-4課' }],
  units: '第1課 我的家',
  strengths: '口語表達清楚',
  weaknesses: '識字量少',
  special: [{ name: '學習策略', mode: '融入', notes: '畫重點' }],
};

test('目標提示詞含規則與代碼，不含基本資料欄的學生姓名', () => {
  const text = buildGoalPrompt({ rules, codes, input: INPUT });
  assert.match(text, /一個學期目標只含一個學習結果/);
  assert.match(text, /評量方式 method：A＝書面/);
  assert.match(text, /學習策略（融入本領域）/);
  assert.match(text, /A生/);
  // 基本資料欄的值不會出現在提示詞裡（姓名、班級、教學者只在 toGoalTables 的 local 帶入）
  for (const secret of ['林小虎', '三年甲班', '陳美玉']) assert.ok(!text.includes(secret));
});

test('現況提示詞列出表上選項，沒觀察的項目要求不要勾', async () => {
  const { doc } = await loadDocx(readFixture('a'));
  const opts = listProfileOptions(doc, detectFields(doc).profile);
  const text = buildProfilePrompt({ rules, options: opts, input: { studentCode: 'A生', observations: { 學業能力: '識字量少' } } });
  assert.match(text, /■ 學業能力\n {2}老師觀察：識字量少/);
  assert.match(text, /未提供，請不要勾選/);
  assert.match(text, /飲食：>能獨立完成/);
});

test('AI 回覆帶 Markdown 圍欄與說明文字時可以解析', () => {
  const reply = '好的，以下是草稿：\n```json\n{ "goalTables": [ { "domain": "數學", "annualGoals": ["1. 能數到 100。"], "semesterGoals": [ { "annual": 1, "goal": "能數到 50。", "span": "115.09.01｜115.10.20", "method": ["B"], "support": "V", "standard": 4 } ] } ], "checks": ["確認"] , }\n```\n有問題再告訴我。';
  const ai = parseAiJson(reply);
  const [t] = toGoalTables(ai, { student: '林小虎', class: '三年甲班', teacher: 'T1', schoolYear: '115', semester: '一' });
  assert.equal(t.domain, '數學');
  assert.deepEqual(t.annualGoals, ['能數到 100。']);
  assert.equal(t.semesterGoals[0].annual, '1');
  assert.equal(t.semesterGoals[0].method, 'B');
  assert.equal(t.semesterGoals[0].standard, '4');
  assert.equal(t.student, '林小虎');
});

test('parseAiJson 找不到 JSON 時給清楚的訊息', () => {
  assert.throws(() => parseAiJson('抱歉我無法回答'), /找不到 JSON/);
});

const goal = (over) => ({ annual: '1', goal: '在圖片提示下，能說出課文主角。', span: '115.09.01｜115.09.30', method: 'B', support: 'P', standard: '4', ...over });
const data = (goals, annual = ['能說出課文重點。', '能用畫重點找出關鍵句。（學習策略）']) => ({ schema: 'iep-form-kit/fill@1', goalTables: [{ domain: '語文', annualGoals: annual, semesterGoals: goals }] });
const rulesOf = (issues) => issues.map((x) => `${x.level}:${x.rule}`);

test('檢查器抓得到一個目標含兩個行為', () => {
  assert.ok(rulesOf(lintFillData(data([goal({ goal: '能說出主角並能寫出地點。' })]), { codes })).includes('warn:single-outcome'));
});

test('檢查器抓得到評量標準低於 4', () => {
  assert.ok(rulesOf(lintFillData(data([goal({ standard: '3' })]), { codes })).includes('error:criterion-4-5'));
});

test('檢查器抓得到評量日期超出起訖', () => {
  assert.ok(rulesOf(lintFillData(data([goal({ dates: ['115.10.31'] })]), { codes })).includes('error:assess-in-span'));
});

test('檢查器抓得到缺少特需目標', () => {
  const issues = lintFillData(data([goal()], ['能說出課文重點。']), { codes });
  assert.ok(rulesOf(issues).includes('warn:special-needs-required'));
});

test('檢查器：百分比寫進目標、代碼不在表上、O／X、起訖相同、特需註記', () => {
  const issues = rulesOf(
    lintFillData(
      data([
        goal({ goal: '能說出主角，正確率 80%。' }),
        goal({ method: 'Z' }),
        goal({ results: ['O'] }),
        goal({ annual: '2', goal: '能畫出重點。' }),
      ]),
      { codes },
    ),
  );
  for (const r of ['warn:no-criterion-in-text', 'error:codes', 'error:record-levels', 'warn:span-by-unit', 'warn:special-needs-separate']) assert.ok(issues.includes(r), r);
});

test('檢查器：寫得好的資料沒有 error', () => {
  const issues = lintFillData(
    data([goal(), goal({ span: '115.10.01｜115.10.31' }), goal({ annual: '2', goal: '能用螢光筆畫出段落關鍵句。（學習策略）', span: '115.09.01｜116.01.20' })]),
    { codes },
  );
  assert.deepEqual(issues.filter((x) => x.level === 'error'), []);
  assert.deepEqual(parseSpan('115.9.1-115.9.30'), { start: 1150901, end: 1150930 });
});

test('範例資料檔通過檢查（沒有 error）', () => {
  assert.deepEqual(lintFillData(sampleData(), { codes }).filter((x) => x.level === 'error'), []);
});

test('內容稿 docx：結構正確、內含目標與現況文字', async () => {
  const bytes = await buildDraftDocx(sampleData(), { codes });
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /能在提示下認讀第一課生字。/);
  assert.match(xml, /對普通班（融合）適應的影響/);
  assert.match(xml, /<w:tbl>/);
  const { doc } = await loadDocx(bytes);
  assert.equal(bodyTables(doc).length, 2);
});

test('網頁流程：AI 回覆轉成資料後填進空白表，輸出含學期目標文字', async () => {
  const ai = parseAiJson(JSON.stringify({ goalTables: [{ domain: '數學', annualGoals: ['能做二位數加法。'], semesterGoals: [goal({ goal: '能用定位板算二位數加法。', method: 'D' })] }] }));
  const fill = { schema: 'iep-form-kit/fill@1', goalTables: toGoalTables(ai, { schoolYear: '115', semester: '一', student: 'A生' }) };
  const { bytes } = await fillDocx(readFixture('a'), fill);
  const zip = await JSZip.loadAsync(bytes);
  assert.match(await zip.file('word/document.xml').async('string'), /能用定位板算二位數加法。/);
  assert.equal((await detectDocx(bytes)).goalTables[0].slots, 1);
});

test('命令列 lint：有 error 時結束碼 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iep-lint-'));
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, JSON.stringify(data([goal({ standard: '3' })])));
  const r = spawnSync(process.execPath, [root('bin/iep-form.mjs'), 'lint', bad, '--codes', 'nantou-115'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stdout).some((x) => x.rule === 'criterion-4-5'));
  const good = join(dir, 'good.json');
  writeFileSync(good, JSON.stringify(sampleData()));
  assert.equal(spawnSync(process.execPath, [root('bin/iep-form.mjs'), 'lint', good, '--codes', 'nantou-115']).status, 0);
  assert.equal(spawnSync(process.execPath, [root('bin/iep-form.mjs'), 'lint', good, '--codes', '../x']).status, 2);
});

test('檢查器：學年目標序號只看開頭數字，西元日期不會被截成民國年', () => {
  const issues = lintFillData(data([goal({ annual: '1、2' }), goal({ dates: ['2026/10/05'] })]), { codes });
  assert.ok(!rulesOf(issues).includes('error:annual-ref'));
  assert.equal(parseDate('2026/10/05'), null);
  assert.equal(parseDate('115/10/05'), 1151005);
});

test('內容稿會去掉 XML 不允許的控制字元', async () => {
  const d = sampleData();
  d.goalTables[0].semesterGoals[0].goal = '能認讀\u000b生字\u0001。';
  const xml = await (await JSZip.loadAsync(await buildDraftDocx(d))).file('word/document.xml').async('string');
  assert.match(xml, /能認讀生字。/);
  await loadDocx(await buildDraftDocx(d));
});

test('檢查器：「第1點」對到學年目標 1；特需註記後多一個句號也算', () => {
  const issues = rulesOf(
    lintFillData(data([goal({ annual: '第1點' }), goal({ annual: '2', goal: '能畫出段落關鍵句。（學習策略）。', span: '115.09.01｜116.01.20' })], ['能說出課文重點。', '能用畫重點找出關鍵句。（學習策略）。']), { codes }),
  );
  assert.ok(!issues.includes('error:annual-ref'));
  assert.ok(!issues.includes('warn:special-needs-separate'));
  assert.ok(!issues.includes('warn:special-needs-required'));
});

test('檢查器：「正確率約八成」要提示，「完成、成語、一成不變」不提示', () => {
  assert.ok(rulesOf(lintFillData(data([goal({ goal: '能用直式計算乘法，正確率約八成。' })]), { codes })).includes('warn:no-criterion-in-text'));
  for (const text of ['能讀出八成的生字。', '能讀對生字，答對率約七成。', '能做對兩成以上。', '能做對 7 成以上。'])
    assert.ok(rulesOf(lintFillData(data([goal({ goal: text })]), { codes })).includes('warn:no-criterion-in-text'), text);
  for (const text of ['能完成作業單。', '能說出成語的意思。', '能說出一成不變的意思。', '能說出九成功課的名稱。', '能分享二成果。', '能說出三成分。', '能說出四成效。'])
    assert.ok(!rulesOf(lintFillData(data([goal({ goal: text })]), { codes })).includes('warn:no-criterion-in-text'), text);
});
