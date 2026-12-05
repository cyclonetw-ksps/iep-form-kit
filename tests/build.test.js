import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

for (const page of ['deid.html', 'iep-fill.html']) {
  test(`打包成單一 HTML（${page}）：程式內嵌、CSP 限制連線、沒有外部資源`, () => {
    const r = spawnSync(process.execPath, [root('scripts/build.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const html = readFileSync(root(`dist/${page}`), 'utf8');
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
    assert.match(csp, /default-src 'none'/);
    if (page === 'deid.html') {
      assert.match(csp, /connect-src 'none'/);
      assert.doesNotMatch(csp, /https?:/);
    } else {
      // 填表頁只准連到三家 AI 的 API（老師用自己的金鑰時），其他一律不行
      const connect = csp.match(/connect-src ([^;]+)/)[1].trim().split(/\s+/).sort();
      assert.deepEqual(connect, ['https://api.anthropic.com', 'https://api.openai.com', 'https://generativelanguage.googleapis.com']);
      assert.equal(csp.match(/https?:\/\/[^\s;]+/g).length, 3, '只有 connect-src 有外部網址');
    }
    assert.doesNotMatch(html, /<script[^>]+src=/);
    assert.doesNotMatch(html, /<link[^>]+href=/);
    assert.doesNotMatch(html, /\bimport\s*\(/, '不得有動態載入');
    assert.ok(!html.includes('/*APP*/'), '程式沒有內嵌');
    assert.ok(!html.includes('@xmldom'), '瀏覽器版不該打包 xmldom');
  });
}

test('資料包複製到 dist/v1', () => {
  const rules = JSON.parse(readFileSync(root('dist/v1/rules.json'), 'utf8'));
  assert.equal(rules.schema, 'iep-form-kit/rules@1');
  assert.equal(JSON.parse(readFileSync(root('dist/v1/codes/nantou-115.json'), 'utf8')).schema, 'iep-form-kit/codes@1');
});

test('部署用首頁與標頭：首頁連到兩個網頁與資料包，/v1 允許跨網域讀取', () => {
  const html = readFileSync(root('dist/index.html'), 'utf8');
  for (const href of ['iep-fill.html', 'deid.html', 'iep-form.mjs', 'v1/rules.json']) assert.ok(html.includes(`href="${href}"`), href);
  assert.doesNotMatch(html, /<script/);
  const headers = readFileSync(root('dist/_headers'), 'utf8');
  assert.match(headers, /\/v1\/\*\n {2}Access-Control-Allow-Origin: \*/);
});

test('兩個網頁都有回首頁連結，離線開檔時藏起來；填表頁有使用步驟', () => {
  for (const page of ['deid.html', 'iep-fill.html']) {
    const html = readFileSync(root(`dist/${page}`), 'utf8');
    assert.match(html, /<a id="home-link" href="\.\/">回到首頁<\/a>/, page);
    assert.match(html, /location\.protocol === 'file:'/, page);
  }
  const fill = readFileSync(root('dist/iep-fill.html'), 'utf8');
  assert.match(fill, /<h2 id="h0-how">怎麼用<\/h2>/);
  // 說明裡提到的按鈕名稱要和真的按鈕一致
  for (const [id, label] of [['copy-prompt', '複製提示詞'], ['read-reply', '讀入回覆'], ['make-docx', '填進空白表並下載']]) {
    assert.match(fill, new RegExp(`<button[^>]*id="${id}"[^>]*>${label}</button>`), id);
    assert.ok(fill.slice(fill.indexOf('h0-how'), fill.indexOf('h1-blank')).includes(`「${label}」`), label);
  }
});
