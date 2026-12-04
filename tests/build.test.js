import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

for (const page of ['deid.html', 'iep-fill.html']) {
  test(`打包成單一 HTML（${page}）：程式內嵌、CSP 禁止連網、沒有外部資源`, () => {
    const r = spawnSync(process.execPath, [root('scripts/build.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const html = readFileSync(root(`dist/${page}`), 'utf8');
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /connect-src 'none'/);
    assert.doesNotMatch(csp, /https?:/);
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
