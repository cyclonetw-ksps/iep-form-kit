#!/usr/bin/env node
// iep-form 命令列。結束碼：0 成功；1 欄位對不上、檢查有 error、去識別化有殘留或檔案不是 docx；2 用法錯誤。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { detectDocx, fillDocx, loadDocx, detectFields } from '../src/index.js';
import { lintFillData } from '../src/lint.js';
import { listProfileOptions } from '../src/options.js';
import { deidentify, deidentifyFileName } from '../src/deid.js';
import { buildDraftDocx } from '../src/draft.js';
import rules from '../data/v1/rules.json' with { type: 'json' };
import nantou115 from '../data/v1/codes/nantou-115.json' with { type: 'json' };

// 代碼表內嵌，打包成單一檔案後不需要讀磁碟
const CODE_TABLES = { 'nantou-115': nantou115 };

const USAGE = `用法：
  iep-form detect <空白表.docx>
  iep-form options <空白表.docx>
  iep-form fill <空白表.docx> --data <資料.json> --out <輸出.docx> [--report <報告.json>] [--partial]
  iep-form lint <資料.json> [--codes nantou-115]
  iep-form draft <資料.json> --out <內容稿.docx> [--codes nantou-115]
  iep-form deid <檔案.docx|odt ...> --out-dir <資料夾> [--terms <詞表.txt>] [--style mask|code]
  iep-form rules [--codes nantou-115]
代碼表：${Object.keys(CODE_TABLES).join('、')}`;

function fail(code, msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    return fail(2, `資料檔讀不到或不是 JSON：${e.message}`);
  }
};

function codesOf(id) {
  if (!id) return undefined;
  if (!Object.hasOwn(CODE_TABLES, id)) fail(2, `沒有這個代碼表：${id}（可用：${Object.keys(CODE_TABLES).join('、')}）`);
  return CODE_TABLES[id];
}

const print = (obj) => process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        data: { type: 'string' },
        out: { type: 'string' },
        'out-dir': { type: 'string' },
        report: { type: 'string' },
        partial: { type: 'boolean', default: false },
        codes: { type: 'string' },
        terms: { type: 'string' },
        style: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    fail(2, `${e.message}\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  const [cmd, ...inputs] = positionals;
  const input = inputs[0];
  if (values.help) fail(0, USAGE);
  if (!cmd) fail(2, USAGE);

  if (cmd === 'rules') {
    print({ rules, codes: values.codes ? codesOf(values.codes) : CODE_TABLES });
    return;
  }
  if (!input) fail(2, `缺少檔案路徑\n${USAGE}`);
  for (const f of inputs) if (!existsSync(f)) fail(2, `找不到檔案：${f}`);

  try {
    switch (cmd) {
      case 'detect': {
        const report = await detectDocx(readFileSync(input));
        print(report);
        if (report.missing.length) fail(1, `沒找到：${report.missing.join('、')}`);
        return;
      }
      case 'options': {
        const { doc } = await loadDocx(readFileSync(input));
        print(listProfileOptions(doc, detectFields(doc).profile));
        return;
      }
      case 'lint': {
        const issues = lintFillData(readJson(input), { codes: codesOf(values.codes) });
        print(issues);
        const errors = issues.filter((x) => x.level === 'error').length;
        process.stderr.write(`檢查完成：${errors} 個要修、${issues.length - errors} 個建議\n`);
        if (errors) process.exit(1);
        return;
      }
      case 'draft': {
        if (!values.out) fail(2, `draft 需要 --out\n${USAGE}`);
        writeFileSync(values.out, await buildDraftDocx(readJson(input), { codes: codesOf(values.codes) }));
        process.stderr.write(`已輸出內容稿 ${values.out}\n`);
        return;
      }
      case 'deid': {
        const dir = values['out-dir'];
        if (!dir) fail(2, `deid 需要 --out-dir\n${USAGE}`);
        if (values.style && !['mask', 'code'].includes(values.style)) fail(2, '--style 只能是 mask 或 code');
        if (values.terms && !existsSync(values.terms)) fail(2, `找不到詞表檔：${values.terms}`);
        const terms = values.terms ? readFileSync(values.terms, 'utf8') : undefined;
        mkdirSync(dir, { recursive: true });
        let dirty = 0;
        const results = [];
        const used = new Set();
        for (const f of inputs) {
          const { bytes, report } = await deidentify(readFileSync(f), { terms, nameStyle: values.style });
          // 不同學生遮蔽後可能同名（林小虎、林大虎都成林〇虎），也不覆蓋資料夾裡原有的檔案
          let name = deidentifyFileName(basename(f), report);
          while (used.has(name) || existsSync(join(dir, name))) name = name.replace(/(\.\w+)?$/, '-1$1');
          used.add(name);
          writeFileSync(join(dir, name), bytes);
          const replaced = Object.values(report.parts).reduce((a, t) => a + Object.values(t).reduce((x, y) => x + y, 0), 0);
          const residual = report.residual.reduce((a, r) => a + r.count, 0);
          if (residual) dirty += 1;
          // 不印對照表（含原始姓名），只印數量與提醒
          results.push({ file: name, replaced, residual: report.residual, warnings: report.warnings, metadataCleared: report.metadataCleared });
        }
        print(results);
        if (dirty) fail(1, `${dirty} 個檔案重掃後還有殘留，請檢查後再使用`);
        return;
      }
      case 'fill': {
        if (!values.data || !values.out) fail(2, `fill 需要 --data 與 --out\n${USAGE}`);
        const { bytes, report } = await fillDocx(readFileSync(input), readJson(values.data), { partial: values.partial });
        writeFileSync(values.out, bytes);
        if (values.report) writeFileSync(values.report, `${JSON.stringify(report, null, 2)}\n`);
        process.stderr.write(`已輸出 ${values.out}：填入 ${report.filled.length} 項`);
        process.stderr.write(report.unmatched.length ? `，${report.unmatched.length} 項對不上（見報告）\n` : '\n');
        return;
      }
      default:
        fail(2, `不認得的指令：${cmd}\n${USAGE}`);
    }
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
