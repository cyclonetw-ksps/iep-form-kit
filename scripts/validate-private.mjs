// 本機用：對真實 IEP（不進 repo）跑偵測，只印出代號與結構，不印任何內文。
// 用法：IEP_PRIVATE_DIR=<資料夾> pnpm validate:private
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectDocx } from '../src/index.js';

const dir = process.env.IEP_PRIVATE_DIR;
if (!dir) {
  process.stderr.write('請設定 IEP_PRIVATE_DIR 指到放真實 IEP 的本機資料夾（不要放在 repo 裡）。\n');
  process.exit(2);
}
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const rel = relative(repoRoot, resolve(dir));
const insideRepo = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
if (insideRepo && rel.split(/[\\/]/)[0] !== 'private') {
  process.stderr.write('IEP_PRIVATE_DIR 在 repo 裡但不在 private/ 底下，請改放 repo 外或 private/（已被 .gitignore 排除）。\n');
  process.exit(2);
}

const files = readdirSync(dir).filter((f) => f.endsWith('.docx')).sort();
let bad = 0;
for (const [i, f] of files.entries()) {
  const code = `#${String(i + 1).padStart(2, '0')}`;
  try {
    const r = await detectDocx(readFileSync(join(dir, f)));
    const g = r.goalTables.map((t) => `表${t.table}(${t.slots}組×${t.rowsPerGoal}列${t.missing.length ? `,缺${t.missing.join('/')}` : ''})`);
    const ok = r.goalTables.length > 0;
    if (!ok) bad += 1;
    process.stdout.write(`${ok ? '通過' : '失敗'} ${code} 目標表${r.goalTables.length}張 ${g.join(' ')} 現況項目${r.profile.items.length} 缺:${r.missing.join('/') || '無'}\n`);
  } catch (e) {
    bad += 1;
    process.stdout.write(`失敗 ${code} ${e.code ?? e.name}\n`);
  }
}
process.stdout.write(`共 ${files.length} 份，${bad} 份失敗\n`);
process.exit(bad ? 1 : 0);
