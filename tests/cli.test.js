import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURES, sampleData } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/iep-form.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const tmp = () => mkdtempSync(join(tmpdir(), 'iep-form-'));

test('detect 印出 JSON 報告，結束碼 0', () => {
  const r = run('detect', FIXTURES.a);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.goalTables[0].table, 14);
});

test('fill 成功時輸出檔案，結束碼 0', () => {
  const dir = tmp();
  const data = join(dir, 'data.json');
  const out = join(dir, 'out.docx');
  const rep = join(dir, 'report.json');
  writeFileSync(data, JSON.stringify(sampleData()));
  const r = run('fill', FIXTURES.a, '--data', data, '--out', out, '--report', rep);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(out));
  assert.deepEqual(JSON.parse(readFileSync(rep, 'utf8')).unmatched, []);
});

test('fill 有欄位對不上時結束碼 1，且不寫出檔案', () => {
  const dir = tmp();
  const d = sampleData();
  d.profile.items['不存在的項目'] = { supplement: 'x' };
  const data = join(dir, 'data.json');
  const out = join(dir, 'out.docx');
  writeFileSync(data, JSON.stringify(d));
  const r = run('fill', FIXTURES.a, '--data', data, '--out', out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /不存在的項目/);
  assert.equal(existsSync(out), false);
});

test('用法錯誤結束碼 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('fill', FIXTURES.a).status, 2);
  assert.equal(run('nope', FIXTURES.a).status, 2);
});
