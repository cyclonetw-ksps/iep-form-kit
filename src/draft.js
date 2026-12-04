// 內容稿：沒有 Word 空白表（例如只有 PDF）時，產出一份新的 docx，依序列出目標與現況，讓老師複製到自己的表上。
import JSZip from 'jszip';

// 先去掉 XML 不允許的控制字元（從 PDF 或 AI 貼來的文字可能夾帶），否則 Word 會說檔案損壞
const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="標楷體" w:cs="Times New Roman"/>';

function run(text, { bold = false, size = 24 } = {}) {
  return `<w:r><w:rPr>${FONT}${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
function para(text, opts = {}) {
  const spacing = `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 60}"/>`;
  const lines = String(text ?? '').split(/\r?\n/);
  return lines.map((line) => `<w:p><w:pPr>${spacing}${opts.center ? '<w:jc w:val="center"/>' : ''}</w:pPr>${run(line, opts)}</w:p>`).join('');
}
function cell(text, width, { bold = false, shade = false } = {}) {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="E7EEF0"/>' : ''}</w:tcPr>${para(text, { bold, size: 22, after: 0 })}</w:tc>`;
}
function table(widths, header, rows) {
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('');
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const tr = (cells, opts) => `<w:tr>${opts?.header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.map((c, i) => cell(c, widths[i], opts)).join('')}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${tr(header, { header: true, bold: true, shade: true })}${rows.map((r) => tr(r)).join('')}</w:tbl>`;
}

/** data：fill@1。回傳 docx 的 Uint8Array。 */
export async function buildDraftDocx(data, { codes } = {}) {
  const body = [];
  body.push(para('IEP 內容稿', { bold: true, size: 32, center: true, after: 120 }));
  body.push(para('本稿依表格順序列出學年、學期目標與學生現況，請複製到貴縣市的 IEP 表上，並由老師確認內容。', { size: 20, after: 200 }));

  for (const t of data.goalTables ?? []) {
    const head = t.title || `${t.schoolYear ?? ''}學年度 第${t.semester ?? ''}學期 ${t.domain ?? ''}領域${t.integrated ? `，融入（${t.integrated}）` : ''}`;
    body.push(para(head, { bold: true, size: 28, before: 240, after: 80 }));
    const who = [t.student && `學生：${t.student}`, t.class && `班級：${t.class}`, t.teacher && `教學者：${t.teacher}`].filter(Boolean).join('　');
    if (who) body.push(para(who));
    body.push(para('學年教育目標', { bold: true, before: 120 }));
    (t.annualGoals ?? []).forEach((g, i) => body.push(para(`${i + 1}. ${String(g).replace(/^\s*\d+\s*[.．、]\s*/, '')}`)));
    body.push(para('學期教育目標', { bold: true, before: 120 }));
    body.push(
      table(
        [900, 4300, 1700, 800, 800, 800],
        ['對應學年目標', '學期教育目標', '起訖日期', '評量方式', '評量支持', '評量標準'],
        (t.semesterGoals ?? []).map((g) => [g.annual, g.goal, g.span, g.method, g.support, g.standard]),
      ),
    );
  }
  if (codes && (data.goalTables ?? []).length) {
    const list = (o) => Object.entries(o ?? {}).map(([k, v]) => `${k} ${v}`).join('、');
    body.push(para(`評量方式：${list(codes.method)}`, { size: 20, before: 120 }));
    body.push(para(`評量支持：${list(codes.support)}`, { size: 20 }));
    body.push(para(`評量標準：${list(codes.standard)}`, { size: 20 }));
  }

  const p = data.profile;
  if (p) {
    body.push(para('學生現況描述與需求評估', { bold: true, size: 28, before: 360, after: 80 }));
    for (const [name, item] of Object.entries(p.items ?? {})) {
      body.push(para(name, { bold: true, before: 120 }));
      if (item.check?.length) body.push(para(`勾選：${item.check.map((c) => c.split('>').pop()).join('、')}`));
      if (item.supplement) body.push(para(`補充說明：${item.supplement}`));
      if (item.needsCheck?.length) body.push(para(`需求評估：${item.needsCheck.map((c) => c.split('>').pop()).join('、')}`));
      if (item.needsText) body.push(para(item.needsText));
    }
    if (p.strengths?.length || p.strengthsNote) body.push(para(`優勢能力：${(p.strengths ?? []).join('、')}${p.strengthsNote ? `。說明：${p.strengthsNote}` : ''}`, { before: 120 }));
    if (p.weaknesses?.length || p.weaknessesNote) body.push(para(`弱勢能力：${(p.weaknesses ?? []).join('、')}${p.weaknessesNote ? `。說明：${p.weaknessesNote}` : ''}`));
    if (p.impact) body.push(para(`對普通班（融合）適應的影響：${p.impact}`));
  }

  const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  );
  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${FONT}<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  );
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${W}"><w:body>${body.join('')}${sect}</w:body></w:document>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
