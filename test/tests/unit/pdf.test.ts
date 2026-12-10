// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { loadJsPdf } from '../../logic/pdf';
import { checkImportFile } from '../../logic/imports';

describe('PDF export (Wave 3)', () => {
  it('jsPDF loads with the table plugin attached', async () => {
    const jsPDF = await loadJsPdf();
    const doc: any = new jsPDF();
    doc.autoTable({ startY: 20, head: [['Stat', 'Us', 'Them']], body: [['Yards', '210', '150']] });
    expect(doc.lastAutoTable.finalY).toBeGreaterThan(20);
    expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
  });
});

describe('SEC-17: import file checks', () => {
  it('accepts spreadsheets and rejects other or oversized files', () => {
    expect(() => checkImportFile({ name: 'roster.xlsx', size: 20_000 })).not.toThrow();
    expect(() => checkImportFile({ name: 'roster.csv', size: 2_000 })).not.toThrow();
    expect(() => checkImportFile({ name: 'evil.html', size: 100 })).toThrow();
    expect(() => checkImportFile({ name: 'big.xlsx', size: 6 * 1024 * 1024 })).toThrow();
  });
});
