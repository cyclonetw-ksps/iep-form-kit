import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDocx } from '../src/index.js';
import { readFixture } from './helpers.js';

for (const key of ['a', 'b']) {
  test(`空白表 ${key}：找到學年／學期目標表與所有欄位角色`, async () => {
    const r = await detectDocx(readFixture(key));
    assert.equal(r.goalTables.length, 1);
    const g = r.goalTables[0];
    assert.equal(g.table, 14);
    assert.equal(g.firstGoalRow, 5);
    assert.equal(g.rowsPerGoal, 2);
    assert.equal(g.slots, 9);
    assert.deepEqual(g.missing, []);
    const keys = g.fields.map((f) => f.key);
    for (const k of ['annual', 'goal', 'span', 'method', 'support', 'standard', 'dates', 'decision', 'note']) {
      assert.ok(keys.includes(k), `缺 ${k}`);
    }
    assert.equal(g.fields.filter((f) => f.key === 'dates').length, 3, '評量日期應有三格');
    assert.ok(g.title && g.student && g.class && g.teacher && g.annualGoals);
  });

  test(`空白表 ${key}：找到現況能力欄位`, async () => {
    const r = await detectDocx(readFixture(key));
    const names = r.profile.items.map((i) => i.name);
    for (const n of ['身體／感官功能', '認知能力', '溝通能力', '學業能力', '情緒／社會技巧']) {
      assert.ok(names.includes(n), `缺 ${n}`);
    }
    for (const i of r.profile.items) {
      assert.equal(i.description.table, 6);
      assert.ok(i.needs, `${i.name} 缺需求格`);
    }
    assert.deepEqual(r.profile.strengths, { table: 7, row: 2, col: 0, label: '優勢能力' });
    assert.equal(r.profile.weaknesses.table, 7);
    assert.equal(r.profile.impact.row, 4);
    assert.deepEqual(r.missing, []);
  });

  test(`空白表 ${key}：報告每個欄位都有名稱與表格、列、欄`, async () => {
    const r = await detectDocx(readFixture(key));
    const locs = [
      ...r.goalTables.flatMap((g) => g.fields),
      ...r.profile.items.flatMap((i) => [i.description, i.needs]),
      r.profile.strengths,
      r.profile.weaknesses,
      r.profile.impact,
    ];
    for (const l of locs) {
      assert.equal(typeof l.table, 'number');
      assert.equal(typeof l.row, 'number');
      assert.equal(typeof l.col, 'number');
      assert.ok(l.label || l.name);
    }
  });
}

test('不是 docx 的檔案回報 not-docx', async () => {
  await assert.rejects(detectDocx(new Uint8Array([1, 2, 3])), (e) => e.code === 'not-docx');
});
