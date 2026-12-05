// 產出 dist/：每個網頁打包成單一 HTML（程式內嵌，不需要網路），資料包複製到 dist/v1。
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

const PAGES = [
  { entry: 'web/app.js', html: 'web/deid.html', out: 'dist/deid.html' },
  { entry: 'web/fill-app.js', html: 'web/fill.html', out: 'dist/iep-fill.html' },
];

mkdirSync(root('dist'), { recursive: true });
for (const page of PAGES) {
  const result = await build({
    entryPoints: [root(page.entry)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome110', 'firefox115', 'safari16'],
    minify: true,
    legalComments: 'inline',
    alias: { '@xmldom/xmldom': root('web/native-dom.js') },
    write: false,
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const shell = readFileSync(root(page.html), 'utf8');
  if (/<script[^>]+src=|<link[^>]+href=|https?:\/\//.test(shell)) throw new Error(`${page.html} 不應引用外部資源`);
  const html = shell.replace('<script>/*APP*/</script>', () => `<script>${js}</script>`);
  writeFileSync(root(page.out), html);
  process.stdout.write(`${page.out} ${(html.length / 1024).toFixed(0)} KB\n`);
}
cpSync(root('data/v1'), root('dist/v1'), { recursive: true });
// 部署用的首頁與回應標頭（首頁沒有程式，直接複製）
cpSync(root('web/index.html'), root('dist/index.html'));
cpSync(root('web/_headers'), root('dist/_headers'));
process.stdout.write('dist/v1 資料包\n');

// 命令列打包成單一檔案：依賴與資料包內嵌，下載後只要有 Node 22 以上就能跑
await build({
  entryPoints: [root('bin/iep-form.mjs')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  legalComments: 'inline',
  // 原檔第一行的 #!/usr/bin/env node 由 esbuild 保留；CommonJS 依賴（jszip）要用到 require
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  outfile: root('dist/iep-form.mjs'),
});
process.stdout.write('dist/iep-form.mjs 單檔命令列\n');
