// WordprocessingML 的小工具：只依 DOM 標準 API，瀏覽器與 Node（@xmldom/xmldom）都能用。

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export class IepFormError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** 直接子元素中名為 w:<name> 的元素。 */
export function kids(el, name) {
  const out = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && n.namespaceURI === W_NS && n.localName === name) out.push(n);
  }
  return out;
}

export function kid(el, name) {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && n.namespaceURI === W_NS && n.localName === name) return n;
  }
  return null;
}

/** 所有後代中名為 w:<name> 的元素（文件順序）。 */
export function all(el, name) {
  return Array.from(el.getElementsByTagNameNS(W_NS, name));
}

export function wattr(el, name) {
  if (!el) return null;
  if (el.hasAttributeNS && el.hasAttributeNS(W_NS, name)) return el.getAttributeNS(W_NS, name);
  const v = el.getAttribute(`w:${name}`);
  return v === '' || v == null ? null : v;
}

/** 元素內所有 w:t 文字串接。 */
export function textOf(el) {
  return all(el, 't').map((t) => t.textContent).join('');
}

export function wEl(doc, name) {
  return doc.createElementNS(W_NS, `w:${name}`);
}

/** 設定 w:t 文字；前後有空白時加 xml:space="preserve"，否則 Word 會吃掉空白。 */
export function setT(t, text) {
  while (t.firstChild) t.removeChild(t.firstChild);
  t.appendChild(t.ownerDocument.createTextNode(text));
  if (/^\s|\s$/.test(text)) t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
}

export function insertAfter(node, ref) {
  const parent = ref.parentNode;
  if (ref.nextSibling) parent.insertBefore(node, ref.nextSibling);
  else parent.appendChild(node);
}

/** 去掉空白、全形空白後比較用。 */
export function squash(s) {
  return String(s ?? '').replace(/[\s　]+/g, '');
}
