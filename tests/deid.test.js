import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { deidentify, findPersonalData, deidentifyFileName, maskName } from '../src/deid.js';
import { buildFakeDocx, buildFakeOdt, FAKE } from './deid-fixture.js';
import { readFixture, snapshot } from './helpers.js';
import { W_NS } from '../src/ooxml.js';

async function partText(bytes, name) {
  const zip = await JSZip.loadAsync(bytes);
  return zip.file(name).async('string');
}

test('先找出姓名：標籤後、表格姓名欄、生日格', async () => {
  const found = await findPersonalData(await buildFakeDocx());
  for (const n of [FAKE.student, FAKE.parent, FAKE.teacher]) assert.ok(found.names.includes(n), `沒找到 ${n}`);
  assert.ok(found.values.some((v) => v.includes('105')), '沒找到表格裡的生日');
});

test('虛構個資樣本處理後重掃殘留 0 筆', async () => {
  const { bytes, report } = await deidentify(await buildFakeDocx());
  assert.deepEqual(report.residual, []);
  const doc = await partText(bytes, 'word/document.xml');
  for (const v of Object.values(FAKE)) assert.ok(!doc.includes(v), `本文仍有 ${v}`);
  assert.ok(!doc.includes('小虎在'), '只寫名字的地方沒換到');
  assert.ok(doc.includes(maskName(FAKE.student)));
  assert.ok(doc.includes('南投縣埔里鎮（地址已遮蔽）'));
});

test('被拆成多個 run 的姓名也被替換', async () => {
  const { bytes } = await deidentify(await buildFakeDocx());
  const doc = new DOMParser().parseFromString(await partText(bytes, 'word/document.xml'), 'text/xml');
  const p = Array.from(doc.getElementsByTagNameNS(W_NS, 'p'))[1];
  assert.equal(p.textContent, '本學期林〇虎能主動舉手發言。');
});

test('頁首的個資被替換', async () => {
  const { bytes } = await deidentify(await buildFakeDocx());
  const h = await partText(bytes, 'word/header1.xml');
  assert.ok(!h.includes(FAKE.student));
  assert.ok(h.includes(maskName(FAKE.student)));
});

test('註解的個資被替換', async () => {
  const { bytes } = await deidentify(await buildFakeDocx());
  const c = await partText(bytes, 'word/comments.xml');
  assert.ok(!c.includes(FAKE.parent), '註解內文');
  assert.ok(!c.includes(FAKE.teacher), '註解作者');
  assert.ok(!c.includes('CMY'), '註解縮寫');
});

test('文件摘要的作者欄位被清空', async () => {
  const { bytes, report } = await deidentify(await buildFakeDocx());
  const core = await partText(bytes, 'docProps/core.xml');
  assert.ok(!core.includes(FAKE.teacher));
  assert.ok(!core.includes(FAKE.student));
  assert.ok(report.metadataCleared >= 3);
});

test('超連結的 mailto 被替換', async () => {
  const { bytes } = await deidentify(await buildFakeDocx());
  const rels = await partText(bytes, 'word/_rels/document.xml.rels');
  assert.ok(!rels.includes(FAKE.email));
});

test('處理後每個 run 的格式設定等於原檔', async () => {
  const src = await buildFakeDocx();
  const { bytes } = await deidentify(src);
  const rprs = async (b) =>
    Array.from(new DOMParser().parseFromString(await partText(b, 'word/document.xml'), 'text/xml').getElementsByTagNameNS(W_NS, 'r')).map(
      (r) => r.getElementsByTagNameNS(W_NS, 'rPr')[0]?.toString(),
    );
  assert.deepEqual(await rprs(bytes), await rprs(src));
});

for (const key of ['a', 'b']) {
  test(`南投空白表 ${key} 處理後表格數等於原檔、題幹文字不變`, async () => {
    const src = readFixture(key);
    const { bytes, report } = await deidentify(src);
    const [before, after] = await Promise.all([snapshot(src), snapshot(bytes)]);
    assert.equal(after.tables.length, before.tables.length);
    assert.deepEqual(after.signatures, before.signatures);
    const changed = Object.entries(report.parts).filter(([part, t]) => part.startsWith('word/') && Object.keys(t).some((k) => k !== 'author'));
    assert.deepEqual(changed, [], '空白表不該有任何文字被換掉');
    assert.equal(after.allText, before.allText);
  });
}

test('使用者自填的詞與代號優先', async () => {
  const { bytes, report } = await deidentify(await buildFakeDocx(), { terms: `${FAKE.student}=A生\n埔里=某地` });
  const doc = await partText(bytes, 'word/document.xml');
  assert.ok(doc.includes('A生'));
  assert.ok(!doc.includes(FAKE.student));
  assert.deepEqual(report.residual, []);
});

test('代號模式：姓名換成人物A、人物B', async () => {
  const { bytes } = await deidentify(await buildFakeDocx(), { nameStyle: 'code' });
  const doc = await partText(bytes, 'word/document.xml');
  assert.match(doc, /人物[A-C]/);
});

test('odt 也能處理', async () => {
  const { bytes, report } = await deidentify(await buildFakeOdt());
  assert.equal(report.kind, 'odt');
  assert.deepEqual(report.residual, []);
  const c = await partText(bytes, 'content.xml');
  assert.ok(!c.includes(FAKE.student));
  assert.ok(!c.includes(FAKE.parent));
  const doc = new DOMParser().parseFromString(c, 'text/xml');
  const paras = Array.from(doc.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:text:1.0', 'p')).map((p) => p.textContent);
  assert.ok(paras.includes('本學期林〇虎表現穩定，電話 09xx-xxx-xxx。'), paras.join('|'));
  const meta = await partText(bytes, 'meta.xml');
  assert.ok(!meta.includes(FAKE.teacher));
  const zip = await JSZip.loadAsync(bytes);
  assert.equal(Object.keys(zip.files)[0], 'mimetype', 'odt 的 mimetype 要是第一個檔');
});

test('檔名的姓名也換掉', () => {
  const name = deidentifyFileName(`115-${FAKE.student}-IEP.docx`, { mapping: [{ from: FAKE.student, to: '林〇虎' }] });
  assert.equal(name, '115-林〇虎-IEP-去識別.docx');
});

test('不是 docx 的檔案回報 not-docx', async () => {
  await assert.rejects(deidentify(new Uint8Array([1, 2, 3])), (e) => e.code === 'not-docx');
});

test('exclude 可以排除誤判的姓名', async () => {
  const { bytes } = await deidentify(await buildFakeDocx(), { exclude: [FAKE.teacher] });
  const doc = await partText(bytes, 'word/document.xml');
  assert.ok(doc.includes(FAKE.teacher));
  assert.ok(!doc.includes(FAKE.student));
});

test('autoNames 關掉時只換指定的姓名', async () => {
  const { bytes } = await deidentify(await buildFakeDocx(), { autoNames: false, names: [FAKE.parent] });
  const doc = await partText(bytes, 'word/document.xml');
  assert.ok(!doc.includes(FAKE.parent));
  assert.ok(doc.includes(FAKE.student));
});
