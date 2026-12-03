import PDFDocument from 'pdfkit';
import { formatAmount } from './templates';
import type { OfferVersionResponse } from './releases';

// AB#1234 (story: Download each released offer version as a PDF), criteria 2 and 3.
// The one PDF builder for an offer letter version. It reads only the stored version snapshot passed in, never the live
// offer, so a download always shows the terms and letter the version was released with. Story 13 reuses it for candidates.

const MARGIN = 72;
const NOT_SET = 'Not set';

// Criterion 2: the footer text on every page. The release date is the date part of the stored UTC timestamp.
export function versionFooter(version: OfferVersionResponse): string {
  return `Version ${version.number}, released ${version.releasedAt.slice(0, 10)}`;
}

function compensationText(version: OfferVersionResponse): string {
  const compensation = version.terms.compensation;
  return compensation === null ? NOT_SET : `${compensation.currency} ${formatAmount(compensation.annualAmount)}`;
}

export function renderOfferVersionPdf(version: OfferVersionResponse): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      bufferPages: true,
      info: { Title: `Offer letter, version ${version.number}` },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Criterion 2: the letter text of the version first.
    doc.fontSize(11).text(version.letterText, { align: 'left' });
    doc.moveDown();

    // Criterion 2: then the terms of the version.
    doc.fontSize(13).text('Terms', { underline: false });
    doc.fontSize(11);
    doc.text(`Job title: ${version.terms.jobTitle ?? NOT_SET}`);
    doc.text(`Department: ${version.terms.department ?? NOT_SET}`);
    doc.text(`Joining date: ${version.terms.joiningDate ?? NOT_SET}`);
    doc.text(`Manager: ${version.terms.managerName ?? NOT_SET}`);
    doc.text(`Annual compensation: ${compensationText(version)}`);

    // Criterion 2: the footer on every page, written after all pages exist. lineBreak: false keeps the footer from
    // starting a new page when it sits below the bottom margin.
    const footer = versionFooter(version);
    const range = doc.bufferedPageRange();
    const width = doc.page.width - MARGIN * 2;
    for (let index = range.start; index < range.start + range.count; index += 1) {
      doc.switchToPage(index);
      doc.fontSize(9).text(footer, MARGIN, doc.page.height - MARGIN / 2, {
        width,
        align: 'center',
        lineBreak: false,
      });
    }
    doc.end();
  });
}
