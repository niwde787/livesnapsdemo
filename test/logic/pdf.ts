// PDF export (Wave 3). jsPDF and the table plugin load only when a PDF is made.
// Before: the game report read `window.jspdf`, which nothing ever set, and jspdf-autotable v5 no
// longer attaches `doc.autoTable` on import, so both PDF exports failed.
export const loadJsPdf = async () => {
    const [{ jsPDF }, { applyPlugin }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    applyPlugin(jsPDF);
    return jsPDF;
};
