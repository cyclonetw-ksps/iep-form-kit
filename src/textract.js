// 把 docx／odt 的內文抽成純文字（段落一行、表格一列一行、儲存格以「｜」分隔），給提示詞用。
// 只讀不改；去識別化要在抽文字之前做（見 deid.js）。
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { W_NS, IepFormError } from './ooxml.js';

const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';

const elements = (node) => [...node.childNodes].filter((n) => n.nodeType === 1);
const tidy = (s) => s.replace(/[ \t　]+/g, ' ').trim();

function docxRun(node, out) {
  for (const c of elements(node)) {
    if (c.namespaceURI !== W_NS) continue;
    const name = c.localName;
    if (name === 't') out.push(c.textContent);
    else if (name === 'tab') out.push(' ');
    else if (name === 'br' || name === 'cr') out.push(' ');
    else if (name === 'del' || name === 'instrText') continue;
    else docxRun(c, out);
  }
}
const docxPara = (p) => {
  const out = [];
  docxRun(p, out);
  return tidy(out.join(''));
};

function docxBlock(node, lines) {
  for (const c of elements(node)) {
    if (c.namespaceURI !== W_NS) continue;
    if (c.localName === 'p') {
      const t = docxPara(c);
      if (t) lines.push(t);
    } else if (c.localName === 'tbl') {
      for (const tr of elements(c).filter((x) => x.localName === 'tr')) {
        const cells = elements(tr)
          .filter((x) => x.localName === 'tc')
          .map((tc) => {
            const inner = [];
            docxBlock(tc, inner);
            return inner.join(' / ');
          });
        const row = cells.filter(Boolean);
        if (row.length) lines.push(row.join('｜'));
      }
    } else if (['sdt', 'sdtContent', 'customXml', 'body'].includes(c.localName)) docxBlock(c, lines);
  }
}

function odtBlock(node, lines) {
  for (const c of elements(node)) {
    // 追蹤修訂裡刪除的內容不算內文
    if (c.namespaceURI === TEXT_NS && c.localName === 'tracked-changes') continue;
    if (c.namespaceURI === TEXT_NS && (c.localName === 'p' || c.localName === 'h')) {
      const t = tidy(c.textContent);
      if (t) lines.push(t);
    } else if (c.namespaceURI === TABLE_NS && c.localName === 'table-row') {
      const cells = elements(c)
        .filter((x) => x.localName === 'table-cell')
        .map((cell) => {
          const inner = [];
          odtBlock(cell, inner);
          return inner.join(' / ');
        });
      const row = cells.filter(Boolean);
      if (row.length) lines.push(row.join('｜'));
    } else odtBlock(c, lines);
  }
}

/** bytes：docx 或 odt。回傳純文字（每段一行）。 */
export async function documentText(bytes) {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new IepFormError('not-docx', '讀不到這個檔案，只支援 .docx 與 .odt。');
  }
  const parser = new DOMParser();
  const docx = zip.file('word/document.xml');
  if (docx) {
    const doc = parser.parseFromString(await docx.async('string'), 'text/xml');
    const lines = [];
    docxBlock(doc.documentElement, lines);
    return lines.join('\n');
  }
  const odt = zip.file('content.xml');
  if (odt) {
    const doc = parser.parseFromString(await odt.async('string'), 'text/xml');
    const body = doc.getElementsByTagNameNS(OFFICE_NS, 'text')[0] ?? doc.documentElement;
    const lines = [];
    odtBlock(body, lines);
    return lines.join('\n');
  }
  throw new IepFormError('not-docx', '讀不到這個檔案，只支援 .docx 與 .odt。');
}
