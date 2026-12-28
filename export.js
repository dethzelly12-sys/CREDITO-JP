// Exportación. `sections`: [{ title, head: [..], rows: [[..]], money: [índices en centavos] }]
import { money } from '../shared/domain.js';
const download = (blob, name) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

export async function buildExcel(title, sections) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  for (const s of sections) {
    const ws = wb.addWorksheet(s.title.slice(0, 31));
    ws.addRow(s.head).font = { bold: true };
    // Los textos se escriben como valores, nunca como fórmulas.
    s.rows.forEach((r) => ws.addRow(r.map((v, i) => (s.money.includes(i) ? v / 100 : v))));
    ws.columns.forEach((c, i) => {
      c.width = 20;
      if (s.money.includes(i)) c.numFmt = '"$"#,##0.00';
    });
  }
  return wb.xlsx.writeBuffer();
}

export async function exportExcel(title, sections) {
  const buffer = await buildExcel(title, sections);
  download(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), title + '.xlsx');
}

export async function exportPdf(title, subtitle, sections) {
  const { jsPDF } = await import('jspdf');
  const { autoTable } = await import('jspdf-autotable');
  const pdf = new jsPDF({ orientation: 'landscape' });
  pdf.setFontSize(15);
  pdf.text(title, 14, 15);
  pdf.setFontSize(10);
  pdf.text(subtitle, 14, 21);
  let y = 28;
  for (const s of sections) {
    if (y > 175) { pdf.addPage(); y = 15; }
    pdf.setFontSize(12);
    pdf.text(s.title, 14, y);
    autoTable(pdf, {
      startY: y + 3, head: [s.head],
      body: s.rows.map((r) => r.map((v, i) => (s.money.includes(i) ? money(v) : String(v)))),
      styles: { fontSize: 8 }, headStyles: { fillColor: [24, 64, 56] },
    });
    y = pdf.lastAutoTable.finalY + 10;
  }
  pdf.save(title + '.pdf');
}
