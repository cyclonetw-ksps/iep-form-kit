#!/usr/bin/env node
// 命令列：iep-form detect <空白表.docx>
//         iep-form fill <空白表.docx> --data <資料.json> --out <輸出.docx> [--report <報告.json>] [--partial]
// 結束碼：0 成功；1 有欄位對不上（未輸出檔案）或檔案不是 docx；2 用法錯誤。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { detectDocx, fillDocx } from '../src/index.js';
import { lintFillData } from '../src/lint.js';

const USAGE = `用法：
  iep-form detect <空白表.docx>
  iep-form fill <空白表.docx> --data <資料.json> --out <輸出.docx> [--report <報告.json>] [--partial]
  iep-form lint <資料.json> [--codes nantou-115]`;

const dataPath = (p) => fileURLToPath(new URL(`../data/v1/${p}`, import.meta.url));

function fail(code, msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        data: { type: 'string' },
        out: { type: 'string' },
        report: { type: 'string' },
        partial: { type: 'boolean', default: false },
        codes: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    fail(2, `${e.message}\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  const [cmd, input] = positionals;
  if (values.help || !cmd) fail(cmd ? 0 : 2, USAGE);
  if (!input) fail(2, `缺少檔案路徑\n${USAGE}`);
  if (!existsSync(input)) fail(2, `找不到檔案：${input}`);

  try {
    if (cmd === 'detect') {
      const report = await detectDocx(readFileSync(input));
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      if (report.missing.length) {
        process.stderr.write(`沒找到：${report.missing.join('、')}\n`);
        process.exit(1);
      }
      return;
    }
    if (cmd === 'lint') {
      let data;
      try {
        data = JSON.parse(readFileSync(input, 'utf8'));
      } catch (e) {
        fail(2, `資料檔讀不到或不是 JSON：${e.message}`);
      }
      let codes;
      if (values.codes) {
        if (!/^[a-z0-9-]+$/.test(values.codes) || !existsSync(dataPath(`codes/${values.codes}.json`))) fail(2, `沒有這個代碼表：${values.codes}`);
        codes = JSON.parse(readFileSync(dataPath(`codes/${values.codes}.json`), 'utf8'));
      }
      const issues = lintFillData(data, { codes });
      process.stdout.write(`${JSON.stringify(issues, null, 2)}\n`);
      const errors = issues.filter((x) => x.level === 'error').length;
      process.stderr.write(`檢查完成：${errors} 個要修、${issues.length - errors} 個建議\n`);
      if (errors) process.exit(1);
      return;
    }
    if (cmd === 'fill') {
      if (!values.data || !values.out) fail(2, `fill 需要 --data 與 --out\n${USAGE}`);
      let data;
      try {
        data = JSON.parse(readFileSync(values.data, 'utf8'));
      } catch (e) {
        fail(2, `資料檔讀不到或不是 JSON：${e.message}`);
      }
      const { bytes, report } = await fillDocx(readFileSync(input), data, { partial: values.partial });
      writeFileSync(values.out, bytes);
      if (values.report) writeFileSync(values.report, `${JSON.stringify(report, null, 2)}\n`);
      process.stderr.write(`已輸出 ${values.out}：填入 ${report.filled.length} 項`);
      process.stderr.write(report.unmatched.length ? `，${report.unmatched.length} 項對不上（見報告）\n` : '\n');
      return;
    }
    fail(2, `不認得的指令：${cmd}\n${USAGE}`);
  } catch (e) {
    if (e.code === 'unmatched') {
      if (values.report) writeFileSync(values.report, `${JSON.stringify(e.report, null, 2)}\n`);
      for (const u of e.report.unmatched) process.stderr.write(`對不上：${u.field}${u.value ? `（${u.value}）` : ''}：${u.reason}\n`);
      fail(1, e.message);
    }
    if (e.code === 'not-docx' || e.code === 'bad-data') fail(1, e.message);
    throw e;
  }
}

main(process.argv.slice(2));
