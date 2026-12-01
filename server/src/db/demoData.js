// Demo data lives in an Excel workbook (data/demo-data.xlsx) so it can be edited in Excel and versioned on GitHub.
const path = require('path');
const ExcelJS = require('exceljs');
const FILE = path.join(__dirname, '..', '..', '..', 'data', 'demo-data.xlsx');

const cellValue = (v) => (v && typeof v === 'object' && 'result' in v ? v.result : v && typeof v === 'object' && 'text' in v ? v.text : v);
async function readWorkbook(file = FILE) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const out = {};
  wb.eachSheet((ws) => {
    const head = ws.getRow(1).values.slice(1).map((h) => String(h).trim());
    out[ws.name] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const vals = row.values.slice(1);
      if (!vals.some((v) => v !== null && v !== undefined && v !== '')) return;
      const o = {};
      head.forEach((h, i) => { const v = cellValue(vals[i]); o[h] = v === undefined || v === '' ? null : v; });
      out[ws.name].push(o);
    });
  });
  return out;
}
async function writeWorkbook(sheets, file) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    const cols = rows.length ? Object.keys(rows[0]) : [];
    ws.addRow(cols);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    rows.forEach((r) => ws.addRow(cols.map((c) => (r[c] instanceof Date ? r[c] : r[c] ?? null))));
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.min(40, Math.max(12, c.length + 4, ...rows.map((r) => String(r[c] ?? '').length + 2))); });
  }
  await wb.xlsx.writeFile(file);
}
module.exports = { readWorkbook, writeWorkbook, FILE };
