// 去識別化：docx／odt 都是 ZIP 包 XML。逐段把文字串起來比對，再把替換映回原本的文字節點，
// 不增減 run、不動格式。全部在本機（瀏覽器或 Node）完成，不連網。
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { IepFormError, W_NS } from './ooxml.js';
import { tableGrid, cellAt } from './grid.js';

const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const DC = 'http://purl.org/dc/elements/1.1/';
const CP = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
const EP = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
const META = 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0';

const CJK = '\\u3400-\\u9fff\\uf900-\\ufaff';
const NAME_RE = new RegExp(`^[${CJK}]{2,4}$`);

/** 後面接姓名的標籤。 */
export const NAME_LABELS = [
  '學生姓名', '姓名', '學生', '家長姓名', '家長', '監護人', '父親', '母親', '聯絡人', '主要照顧者',
  '個案管理教師', '個管教師', '教學者', '導師', '主席', '記錄者', '記錄', '填表人', '評量者', '承辦人',
];
/** 表格裡右邊那格整格都是個資的標籤。 */
export const VALUE_LABELS = ['生日', '出生日期', '出生年月日', '身分證字號', '身分證統一編號', '戶籍地址', '通訊地址', '居住地址', '地址', '住址', '聯絡電話', '電話', '手機'];
const NOT_NAMES = new Set(['同上', '本人', '父親', '母親', '祖父', '祖母', '外公', '外婆', '其他', '學生', '家長', '導師', '老師', '教師', '無']);

export const PATTERNS = {
  id: { name: '身分證字號', re: /(?<![A-Za-z0-9])[A-Z][1289A-D]\d{8}(?![0-9])/g, mask: (m) => `${m.slice(0, 2)}********` },
  mobile: { name: '手機', re: /(?<!\d)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g, mask: () => '09xx-xxx-xxx' },
  phone: { name: '市話', re: /(?<![\d.])\(?0[2-8]\d?\)?[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g, mask: () => '0x-xxxxxxx' },
  email: { name: '電子郵件', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, mask: () => 'xxx@xxx' },
  address: {
    name: '地址',
    re: new RegExp(
      `((?:[${CJK}]{2}[縣市])?[${CJK}]{1,3}[鄉鎮市區])[${CJK}0-9０-９]{1,12}?[村里路街道巷弄鄰][^，。；\\s]{0,24}?[號樓](?:之[0-9０-９]+)?`,
      'g',
    ),
    mask: (m, g1) => `${g1 ?? ''}（地址已遮蔽）`,
  },
  birthday: {
    name: '生日',
    re: /((?:生日|出生日期|出生年月日)[ 　]*[：:][ 　]*)((?:民國)?[ 　]*\d{2,4}[ 　]*[年./-][ 　]*\d{1,2}[ 　]*[月./-][ 　]*\d{1,2}[ 　]*日?)/g,
    mask: (m, g1) => `${g1}○年○月○日`,
  },
};

export function maskName(name) {
  if (name.length <= 2) return `${name[0]}〇`;
  return name[0] + '〇'.repeat(name.length - 2) + name.at(-1);
}

// 表單常見的欄位用詞，結尾是這些的不會是姓名
const FORM_WORD = /(地址|評量|標準|成效|方式|日期|時間|項目|內容|說明|結果|名稱|類別|職稱|教師|人員|班級|電話|狀況|能力|需求|策略|目標|領域|科目|課程|服務|情形|紀錄|記錄|備註|簽名|單位|期間|表現|資料|支持|決定|代碼|勾選|姓名|性別|年級)$/;
// 稱謂結尾（王老師、林先生）：整串照樣遮蔽，但不另外拆出「名字」規則，以免全文的「老師」被換掉
export const TITLE = /(老師|先生|小姐|女士|同學|媽媽|爸爸|阿姨|叔叔|阿嬤|阿公|主任|組長|校長|醫師|治療師)$/;
const titled = (s) => TITLE.test(s) && s.replace(TITLE, '').length >= 1;
const isName = (s) => NAME_RE.test(s) && !NOT_NAMES.has(s) && !FORM_WORD.test(s) && !/[年月日班□○■●]/.test(s);
/** 三字姓名的名字部分可不可以單獨替換。 */
const givenOf = (name) => {
  if (name.length !== 3 || titled(name)) return null;
  const given = name.slice(1);
  if (NOT_NAMES.has(given) || TITLE.test(given) || FORM_WORD.test(given)) return null;
  return given;
};
const maskTitled = (s) => {
  const title = s.match(TITLE)[0];
  return `${'〇'.repeat(Math.max(1, s.length - title.length))}${title}`;
};
/** 整欄往下都是姓名的欄標題。 */
const COLUMN_NAME_LABELS = /^(姓名|學生姓名|家長姓名|教師姓名|成員姓名)$/;

/** 從「標籤：姓名」抓出姓名。 */
export function findLabeledNames(text) {
  const out = new Set();
  const re = new RegExp(
    `(?:${NAME_LABELS.join('|')})[ \\u3000]*[：:][ \\u3000]*([${CJK}]{2,4})(?=$|[\\s\\u3000，,、。；;（(／/）)]|[0-9])`,
    'g',
  );
  for (const m of text.matchAll(re)) if (isName(m[1])) out.add(m[1]);
  return out;
}

// ---- 文字節點走訪：每段只收屬於自己的文字（文字方塊裡的巢狀段落另算） ----

function docxParagraphs(doc) {
  const out = [];
  const walk = (el, current) => {
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      if (c.namespaceURI === W_NS && c.localName === 'p') {
        const nodes = [];
        out.push(nodes);
        walk(c, nodes);
      } else if (c.namespaceURI === W_NS && (c.localName === 't' || c.localName === 'delText')) {
        if (current && c.firstChild?.nodeType === 3) current.push(c.firstChild);
      } else if (c.namespaceURI === W_NS && (c.localName === 'instrText' || c.localName === 'delInstrText')) {
        // 欄位碼（例：HYPERLINK "mailto:…"）各自一段，不和看得到的文字接在一起
        if (c.firstChild?.nodeType === 3) out.push([c.firstChild]);
      } else walk(c, current);
    }
  };
  walk(doc.documentElement, null);
  return out;
}

function odtParagraphs(doc) {
  const out = [];
  const walk = (el, current) => {
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) {
        if (current) current.push(c);
      } else if (c.nodeType === 1) {
        if (c.namespaceURI === TEXT_NS && (c.localName === 'p' || c.localName === 'h')) {
          const nodes = [];
          out.push(nodes);
          walk(c, nodes);
        } else walk(c, current);
      }
    }
  };
  walk(doc.documentElement, null);
  return out;
}

/** 其他 XML（customXml、圖表、自訂屬性）：每個文字節點各自當一段。 */
function looseTextNodes(doc) {
  const out = [];
  const walk = (el) => {
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && c.data.trim()) out.push([c]);
      else if (c.nodeType === 1) walk(c);
    }
  };
  walk(doc.documentElement);
  return out;
}

// ---- 比對與改寫 ----

function collectMatches(full, rules) {
  const hits = [];
  for (const rule of rules) {
    rule.re.lastIndex = 0;
    for (const m of full.matchAll(rule.re)) {
      if (!m[0]) continue;
      hits.push({ start: m.index, end: m.index + m[0].length, to: rule.replace(m), rule: rule.key, order: rule.order });
    }
  }
  // 先出現的優先；同位置時使用者指定的詞優先，再來是比較長的
  hits.sort((a, b) => a.start - b.start || a.order - b.order || b.end - a.end);
  const chosen = [];
  let cursor = 0;
  for (const h of hits) {
    if (h.start >= cursor) {
      chosen.push(h);
      cursor = h.end;
    }
  }
  return chosen;
}

function rewriteParagraph(textNodes, rules, tally) {
  if (!textNodes.length) return;
  const full = textNodes.map((n) => n.data).join('');
  if (!full) return;
  const matches = collectMatches(full, rules);
  if (!matches.length) return;
  const owner = [];
  textNodes.forEach((n, i) => {
    for (let k = 0; k < n.data.length; k += 1) owner.push(i);
  });
  const pieces = textNodes.map(() => []);
  let mi = 0;
  for (let pos = 0; pos < full.length; ) {
    const m = matches[mi];
    if (m && pos === m.start) {
      // 替換文字放在比對起點所在的節點，沿用那個 run 的格式
      pieces[owner[pos]].push(m.to);
      tally(m.rule);
      pos = m.end;
      mi += 1;
    } else {
      pieces[owner[pos]].push(full[pos]);
      pos += 1;
    }
  }
  textNodes.forEach((n, i) => {
    const next = pieces[i].join('');
    if (next !== n.data) n.data = next;
  });
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseTerms(input) {
  if (!input) return [];
  if (typeof input === 'string') {
    return parseTerms(
      input
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => {
          const [from, to] = line.split(/\s*[=＝]\s*/);
          return { from, to };
        }),
    );
  }
  return input
    .map((t) => (typeof t === 'string' ? { from: t } : t))
    .map((t) => {
      const from = String(t.from ?? '').trim();
      const to = String(t.to ?? '').trim();
      return { from, to: to || (isName(from) ? maskName(from) : '（已遮蔽）') };
    })
    .filter((t) => t.from);
}

/** 依姓名、使用者詞表、樣式規則組出替換規則。回傳 { rules, mapping }。 */
export function buildRules({ names = [], terms = [], values = [], patterns, nameStyle = 'mask', givenNames = true } = {}) {
  const rules = [];
  const mapping = [];
  const add = (key, from, to, order) => {
    if (!from || rules.some((r) => r.from === from)) return;
    rules.push({ key, from, order, re: new RegExp(escapeRe(from), 'g'), replace: () => to });
  };
  for (const t of parseTerms(terms)) {
    add('term', t.from, t.to, 0);
    mapping.push(t);
    // 自填的三字姓名，只寫名字的地方也一起換
    const given = isName(t.from) ? givenOf(t.from) : null;
    if (givenNames && given) add('term', given, isName(t.to) && !titled(t.to) ? `〇${t.to.at(-1)}` : t.to, 0);
  }
  let code = 0;
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (rules.some((r) => r.from === name)) continue;
    const to = nameStyle === 'code' ? `人物${String.fromCharCode(65 + (code++ % 26))}` : titled(name) ? maskTitled(name) : maskName(name);
    add('name', name, to, 1);
    mapping.push({ from: name, to });
    // 三個字的姓名，敘述裡常只寫名字（例：小明今天…）
    const given = givenOf(name);
    if (givenNames && given) add('name', given, nameStyle === 'code' ? to : `〇${name.at(-1)}`, 2);
  }
  for (const v of values) add('value', v, '（已遮蔽）', 1);
  for (const key of patterns ?? Object.keys(PATTERNS)) {
    const p = PATTERNS[key];
    if (p) rules.push({ key, order: 3, re: new RegExp(p.re.source, 'g'), replace: (m) => p.mask(m[0], m[1], m[2]) });
  }
  return { rules, mapping };
}

// ---- 從表格找姓名與個資值 ----

const cellText = (tc) => tc.textContent.replace(/[\s　]/g, '');
const cellParagraphs = (tc) =>
  docxParagraphs({ documentElement: tc })
    .map((nodes) => nodes.map((n) => n.data).join('').trim())
    .filter(Boolean);

function docxTableFindings(doc) {
  const names = new Set();
  const values = new Set();
  const nameLabel = new RegExp(`^(${NAME_LABELS.join('|')})[：:]?$`);
  const valueLabel = new RegExp(`^(${VALUE_LABELS.join('|')})[：:]?$`);
  for (const tbl of Array.from(doc.getElementsByTagNameNS(W_NS, 'tbl'))) {
    const grid = tableGrid(tbl);
    grid.forEach((row, r) => {
      row.cells.forEach((c, i) => {
        const label = cellText(c.tc);
        const right = row.cells[i + 1];
        if (nameLabel.test(label)) {
          // 標籤右邊一格
          if (right && isName(cellText(right.tc))) names.add(cellText(right.tc));
        }
        if (COLUMN_NAME_LABELS.test(label)) {
          // 欄標題：同一欄往下每一格
          for (let rr = r + 1; rr < grid.length; rr += 1) {
            const below = cellAt(grid, rr, c.col);
            if (below && below.vMerge !== 'continue' && isName(cellText(below.tc))) names.add(cellText(below.tc));
          }
        }
        if (valueLabel.test(label) && right) {
          for (const p of cellParagraphs(right.tc)) if (/\d/.test(p) && !/[□○■●]/.test(p) && p.length <= 80) values.add(p);
        }
      });
    });
  }
  return { names, values };
}

function odtTableFindings(doc) {
  const names = new Set();
  const nameLabel = new RegExp(`^(${NAME_LABELS.join('|')})[：:]?$`);
  for (const row of Array.from(doc.getElementsByTagNameNS(TABLE_NS, 'table-row'))) {
    const cells = Array.from(row.getElementsByTagNameNS(TABLE_NS, 'table-cell')).filter((c) => c.parentNode === row);
    cells.forEach((c, i) => {
      if (nameLabel.test(cellText(c)) && cells[i + 1] && isName(cellText(cells[i + 1]))) names.add(cellText(cells[i + 1]));
    });
  }
  return { names, values: new Set() };
}

// ---- 套件層 ----

const parse = (xml) => new DOMParser().parseFromString(xml, 'text/xml');
const serialize = (doc) => new XMLSerializer().serializeToString(doc);
function keepDecl(original, xml) {
  if (xml.startsWith('<?xml')) return xml;
  const decl = original.match(/^<\?xml[^>]*\?>/)?.[0];
  return decl ? `${decl}\r\n${xml}` : xml;
}
const readText = async (zip, name) => (zip.file(name) ? zip.file(name).async('string') : null);

const DOCX_TEXT = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;
const DOCX_LOOSE = /^(customXml\/item\d+\.xml|word\/charts\/chart\d+\.xml|docProps\/custom\.xml)$/;
const ODT_TEXT = /^(content|styles)\.xml$/;

function detectKind(zip) {
  if (zip.file('word/document.xml')) return 'docx';
  if (zip.file('content.xml') && zip.file('mimetype')) return 'odt';
  return null;
}

function partsOf(zip, kind) {
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  return {
    text: names.filter((n) => (kind === 'docx' ? DOCX_TEXT : ODT_TEXT).test(n)),
    loose: kind === 'docx' ? names.filter((n) => DOCX_LOOSE.test(n)) : [],
  };
}

function clearElements(doc, list) {
  let n = 0;
  for (const [ns, local] of list) {
    for (const el of Array.from(doc.getElementsByTagNameNS(ns, local))) {
      if (el.textContent) {
        while (el.firstChild) el.removeChild(el.firstChild);
        n += 1;
      }
    }
  }
  return n;
}

/** 欄位碼放在屬性裡的（w:fldSimple w:instr），一樣依規則替換。 */
function rewriteInstrAttrs(doc, rules, tally) {
  for (const el of Array.from(doc.getElementsByTagNameNS(W_NS, 'fldSimple'))) {
    const v = el.getAttributeNS(W_NS, 'instr');
    if (!v) continue;
    const fake = { data: v };
    rewriteParagraph([fake], rules, tally);
    if (fake.data !== v) el.setAttributeNS(W_NS, 'w:instr', fake.data);
  }
}

/** 會帶人名或聯絡方式的屬性值（重掃用）。 */
const SENSITIVE_ATTRS = new Set(['author', 'initials', 'userId', 'providerId', 'instr', 'Target']);
function attrTexts(doc) {
  const out = [];
  const walk = (el) => {
    for (const a of Array.from(el.attributes ?? [])) if (SENSITIVE_ATTRS.has(a.localName) && a.value) out.push(a.value);
    for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) walk(c);
  };
  walk(doc.documentElement);
  return out;
}

/** w:author／w:initials（修訂、註解的作者）改成通用值。 */
function scrubAuthors(doc) {
  let n = 0;
  const walk = (el) => {
    for (const [attr, to] of [['author', '作者'], ['initials', 'A']]) {
      if (el.hasAttributeNS(W_NS, attr) && el.getAttributeNS(W_NS, attr) !== to) {
        el.setAttributeNS(W_NS, `w:${attr}`, to);
        n += 1;
      }
    }
    for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) walk(c);
  };
  walk(doc.documentElement);
  return n;
}

async function loadZip(bytes) {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new IepFormError('not-docx', '這不是 docx 或 odt 檔。舊版 .doc 請先用 Word「另存新檔 → Word 文件 (*.docx)」。');
  }
  const kind = detectKind(zip);
  if (!kind) throw new IepFormError('not-docx', '這不是 docx 或 odt 檔。');
  return { zip, kind };
}

/** 只找出要換掉的姓名與個資值，不改檔（給網頁先讓老師確認名單用）。 */
export async function findPersonalData(bytes) {
  const { zip, kind } = await loadZip(bytes);
  const names = new Set();
  const values = new Set();
  const { text } = partsOf(zip, kind);
  for (const part of text) {
    const doc = parse(await readText(zip, part));
    const paras = kind === 'docx' ? docxParagraphs(doc) : odtParagraphs(doc);
    for (const nodes of paras) for (const n of findLabeledNames(nodes.map((x) => x.data).join(''))) names.add(n);
    const t = kind === 'docx' ? docxTableFindings(doc) : odtTableFindings(doc);
    t.names.forEach((n) => names.add(n));
    t.values.forEach((v) => values.add(v));
  }
  return { kind, names: [...names], values: [...values] };
}

/**
 * 去識別化一份 docx 或 odt。
 * options：terms（使用者詞表，字串每行「原詞=代號」或陣列）、autoNames（預設 true）、
 * names／values（額外要換的姓名與個資值）、exclude（不要換的詞，例如老師取消勾選的誤判）、patterns（預設全開）、nameStyle（'mask' 王〇明｜'code' 人物A）、givenNames（預設 true）。
 * 回傳 { bytes, report }。
 */
export async function deidentify(bytes, options = {}) {
  const { zip, kind } = await loadZip(bytes);
  const found = options.autoNames === false ? { names: [], values: [] } : await findPersonalData(bytes);
  const skip = new Set(options.exclude ?? []);
  const names = new Set([...(options.names ?? []), ...found.names].filter((n) => !skip.has(n)));
  const values = [...new Set([...(options.values ?? []), ...found.values])].filter((v) => !skip.has(v));
  const { rules, mapping } = buildRules({
    names,
    terms: options.terms,
    values,
    patterns: options.patterns,
    nameStyle: options.nameStyle,
    givenNames: options.givenNames !== false,
  });

  const report = { kind, parts: {}, mapping, metadataCleared: 0, warnings: [], residual: [] };
  const tallyFor = (part) => (rule) => {
    report.parts[part] ??= {};
    report.parts[part][rule] = (report.parts[part][rule] ?? 0) + 1;
  };
  const warn = (w) => report.warnings.includes(w) || report.warnings.push(w);

  const { text, loose } = partsOf(zip, kind);
  for (const part of [...text, ...loose]) {
    const xml = await readText(zip, part);
    const doc = parse(xml);
    const tally = tallyFor(part);
    const paras = loose.includes(part) ? looseTextNodes(doc) : kind === 'docx' ? docxParagraphs(doc) : odtParagraphs(doc);
    const userRules = rules.filter((r) => r.key === 'term');
    const otherRules = rules.filter((r) => r.key !== 'term');
    for (const nodes of paras) {
      if (userRules.length) rewriteParagraph(nodes, userRules, tally);
      rewriteParagraph(nodes, otherRules, tally);
    }
    if (kind === 'docx') {
      rewriteInstrAttrs(doc, rules, tally);
      if (scrubAuthors(doc)) tally('author');
      if (doc.getElementsByTagNameNS(W_NS, 'del').length || doc.getElementsByTagNameNS(W_NS, 'ins').length) warn('tracked-changes');
      if (/^word\/comments\.xml$/.test(part) && doc.getElementsByTagNameNS(W_NS, 'comment').length) warn('comments');
    } else {
      report.metadataCleared += clearElements(doc, [[DC, 'creator'], [DC, 'date']]);
      if (doc.getElementsByTagNameNS(TEXT_NS, 'tracked-changes').length) warn('tracked-changes');
    }
    zip.file(part, keepDecl(xml, serialize(doc)));
  }

  if (kind === 'docx') {
    const core = await readText(zip, 'docProps/core.xml');
    if (core) {
      const doc = parse(core);
      report.metadataCleared += clearElements(doc, [
        [DC, 'creator'], [CP, 'lastModifiedBy'], [DC, 'title'], [DC, 'subject'], [CP, 'keywords'], [DC, 'description'], [CP, 'category'],
      ]);
      zip.file('docProps/core.xml', keepDecl(core, serialize(doc)));
    }
    const app = await readText(zip, 'docProps/app.xml');
    if (app) {
      const doc = parse(app);
      report.metadataCleared += clearElements(doc, [[EP, 'Company'], [EP, 'Manager']]);
      // TitlesOfParts 常帶文件標題（可能含姓名）
      for (const t of Array.from(doc.getElementsByTagNameNS(EP, 'TitlesOfParts'))) {
        for (const el of Array.from(t.getElementsByTagName('*'))) {
          if (el.childNodes.length === 1 && el.firstChild.nodeType === 3 && el.firstChild.data) {
            el.firstChild.data = '';
            report.metadataCleared += 1;
          }
        }
      }
      zip.file('docProps/app.xml', keepDecl(app, serialize(doc)));
    }
    const people = await readText(zip, 'word/people.xml');
    if (people) {
      const doc = parse(people);
      let n = 0;
      const walk = (el) => {
        for (const a of Array.from(el.attributes ?? [])) {
          if (a.localName === 'author' || a.localName === 'userId') {
            a.value = '作者';
            n += 1;
          }
        }
        for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) walk(c);
      };
      walk(doc.documentElement);
      report.metadataCleared += n;
      zip.file('word/people.xml', keepDecl(people, serialize(doc)));
    }
    // 超連結裡的 mailto
    for (const rels of Object.keys(zip.files).filter((n) => /^word\/_rels\/.+\.rels$/.test(n))) {
      const xml = await readText(zip, rels);
      if (!/mailto:/i.test(xml)) continue;
      const doc = parse(xml);
      for (const r of Array.from(doc.getElementsByTagName('Relationship'))) {
        if (/^mailto:/i.test(r.getAttribute('Target') ?? '')) {
          r.setAttribute('Target', 'mailto:xxx@xxx');
          tallyFor(rels)('email');
        }
      }
      zip.file(rels, keepDecl(xml, serialize(doc)));
    }
  } else {
    const meta = await readText(zip, 'meta.xml');
    if (meta) {
      const doc = parse(meta);
      report.metadataCleared += clearElements(doc, [
        [DC, 'creator'], [META, 'initial-creator'], [DC, 'title'], [DC, 'subject'], [DC, 'description'], [META, 'keyword'], [META, 'user-defined'],
      ]);
      zip.file('meta.xml', keepDecl(meta, serialize(doc)));
    }
  }

  const images = Object.keys(zip.files).filter((n) => /^(word\/media|Pictures)\//.test(n) && !zip.files[n].dir).length;
  if (images) warn(`images:${images}`);

  if (kind === 'odt') {
    // ODF 規定 mimetype 是第一個檔且不壓縮；重新放入時 JSZip 保留原本的順序
    const mime = (await readText(zip, 'mimetype')) ?? 'application/vnd.oasis.opendocument.text';
    zip.file('mimetype', mime, { compression: 'STORE' });
  }
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  report.residual = await scan(out, { names: [...names], terms: options.terms, values, patterns: options.patterns, givenNames: options.givenNames !== false });
  return { bytes: out, report };
}

/** 重掃：回傳仍命中的項目（只給規則、檔案部分與次數，不含內文）。 */
export async function scan(bytes, { names = [], terms, values = [], patterns, givenNames = true } = {}) {
  const { zip, kind } = await loadZip(bytes);
  const checks = [
    ...parseTerms(terms).flatMap((t) => {
      const given = givenNames && isName(t.from) ? givenOf(t.from) : null;
      return [{ key: 'term', re: new RegExp(escapeRe(t.from), 'g') }, ...(given ? [{ key: 'term', re: new RegExp(escapeRe(given), 'g') }] : [])];
    }),
    ...names.map((n) => ({ key: 'name', re: new RegExp(escapeRe(n), 'g') })),
    ...(givenNames ? names.map(givenOf).filter(Boolean).map((g) => ({ key: 'name', re: new RegExp(escapeRe(g), 'g') })) : []),
    ...values.map((v) => ({ key: 'value', re: new RegExp(escapeRe(v), 'g') })),
    ...(patterns ?? Object.keys(PATTERNS)).map((k) => ({ key: k, re: new RegExp(PATTERNS[k].re.source, 'g') })),
  ];
  const residual = [];
  const { text, loose } = partsOf(zip, kind);
  const metaParts = kind === 'docx'
    ? ['docProps/core.xml', 'docProps/app.xml', 'word/people.xml', ...Object.keys(zip.files).filter((n) => /^word\/_rels\/.+\.rels$/.test(n))]
    : ['meta.xml'];
  for (const part of [...text, ...loose, ...metaParts]) {
    const xml = await readText(zip, part);
    if (xml == null) continue;
    const doc = parse(xml);
    const texts = text.includes(part)
      ? (kind === 'docx' ? docxParagraphs(doc) : odtParagraphs(doc)).map((nodes) => nodes.map((n) => n.data).join(''))
      : [doc.documentElement.textContent];
    if (kind === 'docx') texts.push(...attrTexts(doc));
    for (const t of texts) {
      for (const c of checks) {
        c.re.lastIndex = 0;
        const n = [...t.matchAll(c.re)].filter((m) => !(c.key === 'address' && m[0].includes('已遮蔽'))).length;
        if (n) residual.push({ part, rule: c.key, count: n });
      }
    }
  }
  return residual;
}

/** 檔名也可能有姓名：依同一份對照表改，並加上「-去識別」。 */
export function deidentifyFileName(fileName, report) {
  let out = fileName;
  for (const { from, to } of [...(report.mapping ?? [])].sort((a, b) => b.from.length - a.from.length)) out = out.split(from).join(to);
  for (const key of ['id', 'mobile', 'phone']) out = out.replace(new RegExp(PATTERNS[key].re.source, 'g'), (m) => PATTERNS[key].mask(m));
  return out.replace(/(\.(docx|odt))$/i, '-去識別$1');
}
