// 去識別化網頁：全部在瀏覽器裡處理，不連網。
import JSZip from 'jszip';
import { deidentify, findPersonalData, deidentifyFileName } from '../src/deid.js';

const $ = (id) => document.getElementById(id);
const state = { files: [], found: { names: new Map(), values: new Map() }, outputs: [] };

const WARN_TEXT = {
  'tracked-changes': '文件有追蹤修訂：刪除的文字也已處理，但建議先在 Word「接受所有修訂」再處理一次。',
  comments: '文件有註解：註解內文與作者已處理，分享前可考慮刪除註解。',
  'custom-properties': '文件有自訂屬性，已處理文字，建議再檢查。',
};
const warnText = (w) => (w.startsWith('images:') ? `有 ${w.slice(7)} 張圖片：圖片裡的文字（例如掃描的證明）無法處理，請自己檢查或刪除。` : WARN_TEXT[w] ?? w);

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) e.append(c);
  return e;
}

function setStatus(text) {
  $('status').textContent = text;
}

async function addFiles(list) {
  const accepted = [...list].filter((f) => /\.(docx|odt)$/i.test(f.name));
  const rejected = [...list].filter((f) => !/\.(docx|odt)$/i.test(f.name));
  for (const f of accepted) {
    if (state.files.some((x) => x.name === f.name && x.size === f.size)) continue;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const entry = { name: f.name, size: f.size, bytes, error: null };
    try {
      const found = await findPersonalData(bytes);
      for (const n of found.names) state.found.names.set(n, state.found.names.get(n) ?? true);
      for (const v of found.values) state.found.values.set(v, state.found.values.get(v) ?? true);
    } catch (e) {
      entry.error = e.message;
    }
    state.files.push(entry);
  }
  renderFiles(rejected);
  renderFound();
  state.outputs = [];
  $('results').replaceChildren();
  $('zip').disabled = true;
  $('run').disabled = !state.files.some((f) => !f.error);
}

function renderFiles(rejected = []) {
  const ul = $('files');
  ul.replaceChildren(
    ...state.files.map((f, i) =>
      el(
        'li',
        {},
        `${f.name}（${Math.ceil(f.size / 1024)} KB）`,
        f.error ? el('span', { class: 'bad' }, `　無法讀取：${f.error}`) : '',
        ' ',
        el('button', { class: 'secondary', type: 'button', 'aria-label': `移除 ${f.name}`, onclick: () => removeFile(i) }, '移除'),
      ),
    ),
    ...rejected.map((f) => el('li', { class: 'bad' }, `${f.name}：只收 .docx 或 .odt，舊版 .doc 請先另存成 .docx。`)),
  );
}

function removeFile(i) {
  state.files.splice(i, 1);
  // 重新整理找到的名單
  state.found = { names: new Map(), values: new Map() };
  const keep = state.files;
  state.files = [];
  addFiles(keep.map((f) => new File([f.bytes], f.name)));
}

function renderFound() {
  const box = $('found');
  const items = [
    ...[...state.found.names].map(([v, on]) => ({ kind: 'names', v, on, label: v })),
    ...[...state.found.values].map(([v, on]) => ({ kind: 'values', v, on, label: v })),
  ];
  $('found-hint').textContent = items.length
    ? `自動找到 ${items.length} 項，勾選的會被換掉。誤判的請取消勾選；沒找到的請寫在下方「自己補充」。`
    : state.files.length
      ? '沒有自動找到姓名。請把學生、家長、教師的姓名寫在下方「自己補充」。'
      : '選好檔案後，這裡會列出自動找到的姓名與個資。誤判的請取消勾選。';
  box.replaceChildren(
    ...items.map((it) =>
      el(
        'label',
        {},
        el('input', {
          type: 'checkbox',
          checked: it.on,
          onchange: (e) => state.found[it.kind].set(it.v, e.target.checked),
        }),
        ` ${it.label}`,
      ),
    ),
  );
}

function options() {
  const pick = (m) => [...m].filter(([, on]) => on).map(([v]) => v);
  const skip = (m) => [...m].filter(([, on]) => !on).map(([v]) => v);
  return {
    autoNames: false,
    names: pick(state.found.names),
    values: pick(state.found.values),
    exclude: [...skip(state.found.names), ...skip(state.found.values)],
    terms: $('terms').value,
    nameStyle: document.querySelector('input[name=style]:checked').value,
    givenNames: $('given').checked,
    patterns: [...document.querySelectorAll('input[name=pat]:checked')].map((x) => x.value),
  };
}

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
};

async function run() {
  $('run').disabled = true;
  $('zip').disabled = true;
  state.outputs = [];
  const opts = options();
  const rows = [];
  const usedNames = new Set();
  for (const [i, f] of state.files.entries()) {
    if (f.error) continue;
    setStatus(`處理中（${i + 1}／${state.files.length}）：${f.name}`);
    try {
      const { bytes, report } = await deidentify(f.bytes, opts);
      let outName = deidentifyFileName(f.name, report);
      while (usedNames.has(outName)) outName = outName.replace(/(\.\w+)$/, '-1$1');
      usedNames.add(outName);
      state.outputs.push({ name: outName, bytes, kind: report.kind });
      const total = Object.values(report.parts).reduce((a, t) => a + Object.values(t).reduce((x, y) => x + y, 0), 0);
      const residual = report.residual.reduce((a, r) => a + r.count, 0);
      rows.push(
        el(
          'tr',
          {},
          el('td', {}, outName),
          el('td', {}, `${total} 處`),
          el('td', { class: residual ? 'bad' : 'ok' }, residual ? `還有 ${residual} 處沒換到，請檢查` : '0'),
          el('td', {}, ...report.warnings.map((w) => el('div', { class: 'warn' }, warnText(w)))),
          el('td', {}, el('button', { type: 'button', class: 'secondary', onclick: () => download(outName, bytes, MIME[report.kind]) }, '下載')),
        ),
      );
    } catch (e) {
      rows.push(el('tr', {}, el('td', {}, f.name), el('td', { class: 'bad', colspan: '4' }, `處理失敗：${e.message}`)));
    }
  }
  $('results').replaceChildren(
    el(
      'table',
      {},
      el('caption', { class: 'sr-only' }, '處理結果'),
      el('thead', {}, el('tr', {}, ...['檔案', '換掉', '重掃殘留', '提醒', ''].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, ...rows),
    ),
  );
  setStatus(`完成：${state.outputs.length} 個檔案。下載後請用 Word 打開抽查一次。`);
  $('run').disabled = false;
  $('zip').disabled = !state.outputs.length;
}

async function downloadZip() {
  const zip = new JSZip();
  for (const o of state.outputs) zip.file(o.name, o.bytes);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  download('去識別化檔案.zip', bytes, 'application/zip');
}

const drop = $('drop');
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  addFiles(e.dataTransfer.files);
});
$('pick').addEventListener('change', (e) => {
  addFiles(e.target.files);
  e.target.value = '';
});
$('run').addEventListener('click', run);
$('zip').addEventListener('click', downloadZip);

// 給自動測試用：不經檔案對話框直接放入檔案
window.__deid = { addFiles, run, state };
