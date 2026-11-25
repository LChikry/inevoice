// Development tools both apps load only in development and performance
// builds (never from the main entry): the worked example and its fixture PDFs.
export { makePdf, type FixturePage } from "./minimalPdf";
export { SEEDED_300, seedWorkedExample } from "./workedExample";
