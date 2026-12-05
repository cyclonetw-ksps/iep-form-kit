import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadDocx } from '../src/package.js';
import { detectFields } from '../src/detect.js';
import { listProfileOptions } from '../src/options.js';
import { deidentify } from '../src/deid.js';
import { documentText } from '../src/textract.js';
import { buildWholePrompt, parseWholeReply, toWholeData, openDepth, CONTINUE_PROMPT } from '../src/whole.js';
import JSZip from 'jszip';
import { lintFillData } from '../src/lint.js';
import { fillDocx } from '../src/index.js';
import { readFixture, sampleData } from './helpers.js';
import { buildFakeDocx, FAKE } from './deid-fixture.js';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const rules = JSON.parse(readFileSync(root('data/v1/rules.json'), 'utf8'));
const codes = JSON.parse(readFileSync(root('data/v1/codes/nantou-115.json'), 'utf8'));

async function blankOptions() {
  const { doc } = await loadDocx(readFixture('a'));
  return listProfileOptions(doc, detectFields(doc).profile);
}

test('抽文字：段落一行、表格一列一行，儲存格以「｜」分隔', async () => {
  const text = await documentText(readFixture('a'));
  assert.ok(text.split('\n').length > 20);
  assert.match(text, /學年/);
  assert.match(text, /｜/);
  await assert.rejects(documentText(new Uint8Array([1, 2, 3])), /只支援 \.docx 與 \.odt/);
});

test('學生檔案先去識別化再抽文字：提示詞裡沒有姓名、身分證、電話', async () => {
  const { bytes } = await deidentify(await buildFakeDocx());
  const text = await documentText(bytes);
  for (const v of [FAKE.student, FAKE.parent, FAKE.id, FAKE.mobile, FAKE.email]) assert.ok(!text.includes(v), v);
  const prompt = buildWholePrompt({ rules, codes, input: { studentCode: 'A生', students: [{ name: '現況-去識別.docx', text }] } });
  for (const v of [FAKE.student, FAKE.id, FAKE.mobile]) assert.ok(!prompt.includes(v), v);
  assert.match(prompt, /=== 現況-去識別\.docx ===/);
});

test('總提示詞：列出領域、學期起訖、表上的現況選項、附件與代碼', async () => {
  const options = await blankOptions();
  const prompt = buildWholePrompt({
    rules,
    codes,
    options,
    input: {
      studentCode: 'A生',
      grade: '國小三年級',
      schoolYear: '115',
      semester: '一',
      semesterStart: '115.08.31',
      semesterEnd: '116.01.20',
      domains: [{ name: '語文（國語文）', materials: '康軒三上' }, { name: '數學' }],
      students: [{ name: 's.docx', text: '識字量約二年級。' }],
      plan: '第1-3週 第一課',
      materials: [{ name: '課程計畫.docx', text: '第一單元 認識自己' }],
      attachments: ['國語課本.pdf'],
    },
  });
  for (const s of ['1. 語文（國語文）（教材：康軒三上）', '2. 數學', '從 115.08.31 到 116.01.20', '國語課本.pdf', '第一單元 認識自己', '評量支持 support', options.items[0].name, options.items[0].description[0]])
    assert.ok(prompt.includes(s), s);
  assert.match(prompt, /goalTables 依上面領域的順序輸出/);
});

test('沒有空白表時，現況只寫補充說明', () => {
  const prompt = buildWholePrompt({ rules, codes, input: {} });
  assert.match(prompt, /不要寫 check、needsCheck/);
  assert.match(prompt, /沒有提供；請寫通用目標/);
});

test('讀回覆：完整、有圍欄、截斷、接續貼上', () => {
  const full = JSON.stringify({ goalTables: [{ domain: '數學', annualGoals: ['能算{加法}'], semesterGoals: [] }], checks: [] });
  assert.equal(parseWholeReply(full).ok, true);
  assert.equal(parseWholeReply(`好的，以下是結果：\n\`\`\`json\n${full}\n\`\`\`\n請確認。`).ok, true);
  const cut = full.slice(0, 40);
  const r = parseWholeReply(cut);
  assert.equal(r.ok, false);
  assert.equal(r.truncated, true);
  assert.equal(openDepth('{"a":"}}}"'), 1); // 字串裡的括號不算
  // 接續：前半有圍欄開頭，後半另起一個圍欄
  const joined = `\`\`\`json\n${cut}\n\`\`\`\n\`\`\`json\n${full.slice(40)}\n\`\`\``;
  assert.deepEqual(parseWholeReply(joined.replace(/\n```\n```json\n/, '')).data, JSON.parse(full));
  // 接縫落在字串中間、中間多了換行
  const mid = full.indexOf('能算') + 1;
  assert.deepEqual(parseWholeReply(`${full.slice(0, mid)}\n${full.slice(mid)}`).data, JSON.parse(full));
  // 前後說明文字裡有大括號
  assert.deepEqual(parseWholeReply(`請把 {學生代號} 換掉。\n${full}\n以上，結尾 } 符號。`).data, JSON.parse(full));
  // 前面說明文字有落單的「{」，後面是完整回覆
  assert.deepEqual(parseWholeReply(`請把 {學生代號 換掉。\n${full}`).data, JSON.parse(full));
  // 真的截斷時，不能把裡面的小物件當成回覆
  const deep = JSON.stringify({ goalTables: [{ domain: '數學', annualGoals: ['a'], semesterGoals: [{ annual: '1', goal: 'g' }, { annual: '1', goal: 'h' }] }] });
  assert.equal(parseWholeReply(deep.slice(0, deep.lastIndexOf('{') + 5)).truncated, true);
  assert.equal(parseWholeReply('沒有 JSON').ok, false);
  assert.match(parseWholeReply('{"a": 1 "b": 2}').message, /JSON 格式有誤/);
  assert.match(CONTINUE_PROMPT, /不要重複/);
});

test('整理回覆：教學者只在本機補上、表上沒有的勾選拿掉並提醒、缺領域會提醒', async () => {
  const options = await blankOptions();
  const item = options.items[0];
  const ai = {
    goalTables: [{ domain: '語文（國語文）', annualGoals: ['1. 能認讀常用字。'], semesterGoals: [{ annual: 1, goal: '能認讀第一課生字。', span: '115.09.01｜115.09.30', method: 'B', support: 'P', standard: 4 }] }],
    profile: { items: { [item.name]: { check: [item.description[0], '不存在的選項'], supplement: '說明' }, 不存在的項目: { supplement: 'x' } }, strengths: ['亂寫'], impact: '影響' },
    checks: ['請確認教材'],
  };
  const out = toWholeData(ai, { schoolYear: '115', semester: '一', student: '王小明', class: '三甲', domains: [{ name: '語文（國語文）', teacher: '陳老師' }, { name: '數學', teacher: '林老師' }] }, options);
  assert.equal(out.goalTables[0].teacher, '陳老師');
  assert.equal(out.goalTables[0].student, '王小明');
  assert.equal(out.goalTables[0].annualGoals[0], '能認讀常用字。');
  assert.equal(out.goalTables[0].semesterGoals[0].standard, '4');
  assert.deepEqual(out.profile.items[item.name].check, [item.description[0]]);
  assert.ok(!('不存在的項目' in out.profile.items));
  assert.deepEqual(out.profile.strengths, []);
  for (const s of ['請確認教材', '不存在的選項', '不存在的項目', '亂寫', 'AI 沒有寫「數學」']) assert.ok(out.checks.some((c) => c.includes(s)), s);
});

test('整份回覆整理後可以通過檢查並填進空白表', async () => {
  const sample = sampleData();
  const ai = { goalTables: sample.goalTables.map(({ student, class: c, teacher, ...t }) => t), profile: sample.profile, checks: [] };
  const options = await blankOptions();
  const data = toWholeData(JSON.parse(JSON.stringify(ai)), { schoolYear: '115', semester: '一', student: 'A生', class: '三年甲班', domains: [{ name: '語文（國語文）', teacher: 'T1' }, { name: '數學', teacher: 'T2' }] }, options);
  assert.deepEqual(data.checks, []);
  const fill = { schema: 'iep-form-kit/fill@1', goalTables: data.goalTables, profile: data.profile };
  assert.equal(lintFillData(fill, { codes }).filter((x) => x.level === 'error').length, 0);
  const { report } = await fillDocx(readFixture('a'), fill, { partial: true });
  assert.equal(report.unmatched.length, 0);
  assert.ok(report.filled.length > 10);
});

test('領域只接受名稱相同（忽略空白與全半形括號），對不到不借用別的教學者；現況項目是 null 也不會出錯', () => {
  const ai = { goalTables: [{ domain: '語文(英語文)', annualGoals: [], semesterGoals: [] }, { domain: '英文', annualGoals: [], semesterGoals: [] }], profile: { items: { 學業能力: null } } };
  const out = toWholeData(ai, { domains: [{ name: '語文（國語文）', teacher: 'T1' }, { name: '語文（英語文）', teacher: 'T2' }] }, { items: [{ name: '學業能力', description: [], needs: [] }], strengths: [] });
  assert.equal(out.goalTables[0].domain, '語文（英語文）');
  assert.equal(out.goalTables[0].teacher, 'T2');
  assert.equal(out.goalTables[1].teacher, '');
  assert.ok(out.checks.some((c) => c.includes('「英文」不是你勾選的領域')));
  assert.ok(out.checks.some((c) => c.includes('語文（國語文）')));
});

test('ODT 追蹤修訂裡刪除的段落不抽進提示詞', async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml', `<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:tracked-changes><text:changed-region text:id="c1"><text:deletion><text:p>已刪除的舊句子</text:p></text:deletion></text:changed-region></text:tracked-changes><text:p>現在的內文</text:p></office:text></office:body></office:document-content>`);
  const text = await documentText(await zip.generateAsync({ type: 'uint8array' }));
  assert.equal(text, '現在的內文');
});

test('分開寫：只寫目標的提示詞沒有現況，只寫現況的沒有評量區間；重寫附上目前內容與要求', () => {
  const input = { domains: [{ name: '數學' }], students: [{ name: 's', text: '能數到 100' }] };
  const goals = buildWholePrompt({ rules, codes, input, part: 'goals' });
  assert.ok(!goals.includes('【學生現況】'));
  assert.ok(goals.includes('【評量區間】'));
  const profile = buildWholePrompt({ rules, codes, input, part: 'profile' });
  assert.ok(!profile.includes('【評量區間】'));
  assert.ok(profile.includes('能數到 100'));
  const table = { domain: '數學', annualGoals: ['能計算二位數加法。'], semesterGoals: [] };
  const re = buildWholePrompt({ rules, codes, input, part: 'goals', rewrite: { table, request: '改簡單一點' } });
  assert.ok(re.includes('能計算二位數加法。') && re.includes('改簡單一點') && re.includes('重寫'));
});
