// 讀寫 docx 套件：只換 word/document.xml，其餘檔案（樣式、頁首頁尾、圖片）原封不動。
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { IepFormError } from './ooxml.js';

const DEFAULT_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export async function loadDocx(bytes) {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new IepFormError(
      'not-docx',
      '這不是 docx 檔。舊版 .doc 請先用 Word「另存新檔 → Word 文件 (*.docx)」再上傳。',
    );
  }
  const part = zip.file('word/document.xml');
  if (!part) throw new IepFormError('not-docx', '找不到 word/document.xml，這不是 Word 文件。');
  const xml = await part.async('string');
  const decl = xml.match(/^<\?xml[^>]*\?>/)?.[0] ?? DEFAULT_DECL;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return { zip, doc, decl };
}

export async function saveDocx(pkg) {
  let xml = new XMLSerializer().serializeToString(pkg.doc);
  if (!xml.startsWith('<?xml')) xml = `${pkg.decl}\r\n${xml}`;
  pkg.zip.file('word/document.xml', xml);
  return pkg.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
