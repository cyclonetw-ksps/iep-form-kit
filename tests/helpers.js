import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadDocx } from '../src/package.js';
import { bodyTables, tableGrid, tableSignature } from '../src/grid.js';
import { kids, textOf, all } from '../src/ooxml.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export const FIXTURES = {
  a: here('../fixtures/nantou-115-resource-a.docx'),
  b: here('../fixtures/nantou-115-resource-b.docx'),
};

export const readFixture = (key) => readFileSync(FIXTURES[key]);
export const sampleData = () => JSON.parse(readFileSync(here('../fixtures/sample-fill.json'), 'utf8'));

export async function snapshot(bytes) {
  const { doc } = await loadDocx(bytes);
  const tables = bodyTables(doc);
  return {
    doc,
    tables,
    signatures: tables.map(tableSignature),
    rowCounts: tables.map((t) => kids(t, 'tr').length),
    text: (i) => textOf(tables[i]),
    grid: (i) => tableGrid(tables[i]),
    allText: all(doc, 't').map((t) => t.textContent).join(''),
  };
}
