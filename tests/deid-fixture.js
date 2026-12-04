// 組一份虛構個資的 docx（全部是假資料），測去識別化用。
import JSZip from 'jszip';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const run = (t, bold = false) =>
  `<w:r><w:rPr><w:rFonts w:ascii="標楷體" w:eastAsia="標楷體"/>${bold ? '<w:b/>' : ''}<w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const para = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const cell = (...paras) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${paras.join('')}</w:tc>`;

export const FAKE = {
  student: '林小虎',
  parent: '林大山',
  teacher: '陳美玉',
  id: 'M123456789',
  mobile: '0912-345-678',
  phone: '049-2345678',
  email: 'fake.parent@example.com',
  address: '南投縣埔里鎮中正路100號',
  birthday: '105年3月2日',
  homeroom: '王老師',
  email2: 'field.code@example.com',
  email3: 'simple.field@example.com',
};

export async function buildFakeDocx() {
  const f = FAKE;
  const body = [
    para(run('學生姓名：'), run(f.student)),
    // 姓名被拆成三個 run，第二個是粗體
    para(run('本學期'), run('林'), run('小', true), run('虎能主動舉手發言。')),
    para(run('小虎在數學課需要具體物。')),
    para(run(`家長電話：${f.mobile}，市話：${f.phone}`)),
    para(run(`電子郵件：${f.email}`)),
    para(run(`身分證字號：${f.id}`)),
    para(run(`出生日期：${f.birthday}`)),
    para(run(`住址：${f.address}`)),
    `<w:tbl><w:tblPr><w:tblW w:w="6000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>
      <w:tr>${cell(para(run('成員')))}${cell(para(run('職稱')))}${cell(para(run('姓名')))}</w:tr>
      <w:tr>${cell(para(run('家長')))}${cell(para(run('父親')))}${cell(para(run(f.parent)))}</w:tr>
      <w:tr>${cell(para(run('特教教師')))}${cell(para(run('個管')))}${cell(para(run(f.teacher)))}</w:tr>
      <w:tr>${cell(para(run('生日')))}${cell(para(run(f.birthday.replace(/(\d+)/g, ' $1 '))))}${cell(para(run('')))}</w:tr>
    </w:tbl>`,
    para(run('會議紀錄：'), run(`${f.teacher}老師說明學習狀況。`)),
    para(run(`導師：${f.homeroom}`)),
    para(run('老師會在課堂提醒，林先生同意。')),
    // 欄位碼裡的 email（HYPERLINK 欄位）
    para(
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>',
      `<w:r><w:instrText xml:space="preserve"> HYPERLINK "mailto:${f.email2}" </w:instrText></w:r>`,
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>',
      run('寄信給家長'),
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
    ),
    `<w:p><w:fldSimple w:instr=" HYPERLINK &quot;mailto:${f.email3}&quot; ">${run('寄信')}</w:fldSimple></w:p>`,
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>',
  ].join('');

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rIdM" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:${f.email}" TargetMode="External"/></Relationships>`,
  );
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`);
  zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${W}">${para(run(`${f.student}　個別化教育計畫`))}</w:hdr>`);
  zip.file(
    'word/comments.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="${W}"><w:comment w:id="0" w:author="${f.teacher}" w:initials="CMY">${para(run(`請${f.parent}先生確認`))}</w:comment></w:comments>`,
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${f.student} IEP</dc:title><dc:creator>${f.teacher}</dc:creator><cp:lastModifiedBy>${f.teacher}</cp:lastModifiedBy></cp:coreProperties>`,
  );
  zip.file(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Company>虛構國小</Company><TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>${f.student} IEP</vt:lpstr></vt:vector></TitlesOfParts></Properties>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

export async function buildFakeOdt() {
  const f = FAKE;
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file(
    'META-INF/manifest.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
  );
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.3"><office:body><office:text>
<text:p>學生姓名：${f.student}</text:p>
<text:p>本學期林<text:span text:style-name="B">小</text:span>虎表現穩定，電話 ${f.mobile}。</text:p>
<table:table><table:table-row><table:table-cell><text:p>家長</text:p></table:table-cell><table:table-cell><text:p>${f.parent}</text:p></table:table-cell></table:table-row></table:table>
</office:text></office:body></office:document-content>`,
  );
  zip.file(
    'meta.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><meta:initial-creator>${f.teacher}</meta:initial-creator><dc:creator>${f.teacher}</dc:creator></office:meta></office:document-meta>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}
