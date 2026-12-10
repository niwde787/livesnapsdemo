import { describe, it, expect } from 'vitest';
import { readSpreadsheet, MAX_IMPORT_ROWS } from '../../logic/imports';

const csv = (rows: number) => new File(['Name,Jersey\n' + Array.from({ length: rows - 1 }, (_, i) => `P${i},${i}`).join('\n')], 'roster.csv', { type: 'text/csv' });

describe('W3-R-09: import row limit', () => {
  it('reads a CSV at the limit', async () => {
    const wb = await readSpreadsheet(csv(MAX_IMPORT_ROWS));
    expect(wb.SheetNames.length).toBe(1);
  });
  it('rejects a CSV over the limit with a clear message', async () => {
    await expect(readSpreadsheet(csv(MAX_IMPORT_ROWS + 5))).rejects.toThrow(/more than 2000 rows/);
  });
});
