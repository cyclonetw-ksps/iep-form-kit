import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { buildFakeDocx, FAKE } from './deid-fixture.js';
import { sampleData } from './helpers.js';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const CLI = root('bin/iep-form.mjs');
const blank = root('fixtures/nantou-115-resource-a.docx');
const tmp = () => mkdtempSync(join(tmpdir(), 'iep-agent-'));
const run = (args, cli = CLI, cwd) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd });

test('options 命令列出現況選項（含「前文>選項」）', () => {
  const r = run(['options', blank]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.items.some((i) => i.description.includes('飲食：>能獨立完成')));
});

test('rules 命令印出規則與代碼表；未知代碼表結束碼 2', () => {
  const r = run(['rules', '--codes', 'nantou-115']);
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.rules.schema, 'iep-form-kit/rules@1');
  assert.equal(out.codes.schema, 'iep-form-kit/codes@1');
  assert.equal(run(['rules', '--codes', '../../etc']).status, 2);
});

test('draft 命令輸出含學期目標的內容稿', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'data.json'), JSON.stringify(sampleData()));
  const out = join(dir, '內容稿.docx');
  const r = run(['draft', join(dir, 'data.json'), '--out', out, '--codes', 'nantou-115']);
  assert.equal(r.status, 0, r.stderr);
  const xml = await (await JSZip.loadAsync(readFileSync(out))).file('word/document.xml').async('string');
  assert.match(xml, /能在提示下認讀第一課生字。/);
});

test('deid 命令處理虛構個資樣本後殘留 0，且輸出不印原始姓名', async () => {
  const dir = tmp();
  const src = join(dir, `${FAKE.student}-IEP.docx`);
  writeFileSync(src, await buildFakeDocx());
  const out = join(dir, 'out');
  const r = run(['deid', src, '--out-dir', out]);
  assert.equal(r.status, 0, r.stderr);
  const [report] = JSON.parse(r.stdout);
  assert.deepEqual(report.residual, []);
  assert.ok(report.replaced > 0);
  assert.ok(!r.stdout.includes(FAKE.student) && !r.stderr.includes(FAKE.student), '報告不可含原始姓名');
  const [name] = readdirSync(out);
  assert.match(name, /-去識別\.docx$/);
  assert.ok(!name.includes(FAKE.student));
});

test('deid 命令：輸出同名的檔案不互相覆蓋', async () => {
  const dir = tmp();
  const bytes = await buildFakeDocx();
  // 兩個資料夾裡的同名檔，去識別後檔名一定相同
  for (const sub of ['a', 'b']) {
    mkdirSync(join(dir, sub));
    writeFileSync(join(dir, sub, 'IEP.docx'), bytes);
  }
  const out = join(dir, 'out');
  const r = run(['deid', join(dir, 'a', 'IEP.docx'), join(dir, 'b', 'IEP.docx'), '--out-dir', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(out).sort(), ['IEP-去識別-1.docx', 'IEP-去識別.docx']);
});

test('deid 命令遇到重掃殘留時結束碼 1', async () => {
  const zip = await JSZip.loadAsync(await buildFakeDocx());
  const relsPath = 'word/_rels/document.xml.rels';
  const rels = await zip.file(relsPath).async('string');
  // 超連結網址裡的手機號碼不會被改寫，但重掃會抓到
  zip.file(relsPath, rels.replace('</Relationships>', '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.test/a?tel=0912345678" TargetMode="External"/></Relationships>'));
  const dir = tmp();
  const src = join(dir, 'x.docx');
  writeFileSync(src, await zip.generateAsync({ type: 'uint8array' }));
  const r = run(['deid', src, '--out-dir', join(dir, 'out')]);
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stdout)[0].residual.some((x) => x.rule === 'mobile'));
  assert.equal(run(['deid', src, '--out-dir', join(dir, 'o2'), '--style', 'bad']).status, 2);
  assert.equal(run(['deid', src, '--out-dir', join(dir, 'o3'), '--terms', join(dir, 'no-such.txt')]).status, 2);
});

test('單檔命令列在沒有 node_modules 的資料夾可執行 detect 與 lint', () => {
  const b = spawnSync(process.execPath, [root('scripts/build.mjs')], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const dir = tmp();
  const cli = join(dir, 'iep-form.mjs');
  copyFileSync(root('dist/iep-form.mjs'), cli);
  assert.ok(!existsSync(join(dir, 'node_modules')));
  const d = run(['detect', blank], cli, dir);
  assert.equal(d.status, 0, d.stderr);
  assert.equal(JSON.parse(d.stdout).goalTables.length, 1);
  writeFileSync(join(dir, 'bad.json'), JSON.stringify({ schema: 'iep-form-kit/fill@1', goalTables: [{ domain: '語文', annualGoals: ['能說出重點。'], semesterGoals: [{ annual: '1', goal: '能說出主角。', span: '115.09.01｜115.09.30', method: 'Z', support: 'P', standard: '4' }] }] }));
  const l = run(['lint', join(dir, 'bad.json'), '--codes', 'nantou-115'], cli, dir);
  assert.equal(l.status, 1);
  assert.ok(JSON.parse(l.stdout).some((x) => x.rule === 'codes'), '內嵌代碼表沒有生效');
});

test('SKILL.md 寫明真實姓名不放進提示詞，並列出所有命令', () => {
  const md = readFileSync(root('skills/iep-form/SKILL.md'), 'utf8');
  assert.match(md, /^---\nname: iep-form\ndescription: /);
  assert.match(md, /真實姓名[^\n]*不放進任何提示詞/);
  assert.match(md, /`student` 欄也放代號/);
  assert.doesNotMatch(md, /真實姓名只在最後一步寫進/);
  for (const cmd of ['deid', 'detect', 'options', 'rules', 'lint', 'fill', 'draft']) assert.match(md, new RegExp(`iep-form\\.mjs ${cmd}`));
});
