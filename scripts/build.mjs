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
  if (/<script[^>]+src=|<link[^>]+href=/.test(shell)) throw new Error(`${page.html} 不應引用外部資源`);
  const html = shell.replace('<script>/*APP*/</script>', () => `<script>${js}</script>`);
  writeFileSync(root(page.out), html);
  process.stdout.write(`${page.out} ${(html.length / 1024).toFixed(0)} KB\n`);
}
cpSync(root('data/v1'), root('dist/v1'), { recursive: true });
process.stdout.write('dist/v1 資料包\n');
