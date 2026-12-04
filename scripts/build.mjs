// 產出 dist/deid.html：把 web/app.js 與核心程式打包成一個檔，內嵌進網頁，不需要網路。
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

const result = await build({
  entryPoints: [root('web/app.js')],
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
const html = readFileSync(root('web/deid.html'), 'utf8').replace('<script>/*APP*/</script>', () => `<script>${js}</script>`);
if (/<script[^>]+src=|<link[^>]+href=|https?:\/\/(?!www\.w3\.org|schemas\.|purl\.org|ns\.adobe|schemas\.microsoft|urn)/.test(html.replace(js, ''))) {
  throw new Error('網頁外殼不應引用任何外部資源');
}
mkdirSync(root('dist'), { recursive: true });
writeFileSync(root('dist/deid.html'), html);
process.stdout.write(`dist/deid.html ${(html.length / 1024).toFixed(0)} KB\n`);
