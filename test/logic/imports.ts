// Spreadsheet imports (Wave 3, SEC-17): size, type and row limits before parsing.
import * as XLSX from 'xlsx';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
const ALLOWED = /\.(xlsx|xls|csv)$/i;

export class ImportFileError extends Error {}

export const checkImportFile = (file: { name: string; size: number }) => {
    if (!ALLOWED.test(file.name)) throw new ImportFileError('Please choose an Excel (.xlsx, .xls) or CSV file.');
    if (file.size > MAX_IMPORT_BYTES) throw new ImportFileError('That file is too large (5 MB max).');
};

/** Read a spreadsheet the same way as before, with a file-size check and a row cap per sheet. */
export const readSpreadsheet = async (file: File): Promise<XLSX.WorkBook> => {
    checkImportFile(file);
    const data = await file.arrayBuffer();
    // One extra row is read so an over-long sheet can be detected for every format (CSV files
    // don't report their full size). Say so instead of silently reading only part. W3-R-09
    const workbook = XLSX.read(data, { sheetRows: MAX_IMPORT_ROWS + 1 });
    for (const name of workbook.SheetNames) {
        const ws: any = workbook.Sheets[name];
        const rows = ws && ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).e.r + 1 : 0;
        if (rows > MAX_IMPORT_ROWS || (ws && ws['!fullref'] && ws['!fullref'] !== ws['!ref'])) {
            throw new ImportFileError(`Sheet "${name}" has more than ${MAX_IMPORT_ROWS} rows. Please split it or remove unused rows.`);
        }
    }
    return workbook;
};
