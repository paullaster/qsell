import { cachedLogo } from '@/server/domains/company/logo-source';
import { labelled, usable } from '@/lib/values';
import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { InvoicePdfPort, InvoicePayload } from '@/server/ports/communications';
import { isSlipPaper } from '@/lib/print-profiles';
import { A4_OPTIONS, markEachPage, pageSizePt, type PrintOptions } from './print-options';
import { invoiceSlip } from './invoice-slip';
import { renderSlipPdf } from './pdfkit-slip.adapter';
import { resolveDocumentLayouts } from '@/lib/document-layouts';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';

function money(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function nonEmpty(parts: (string | null | undefined)[]): string[] {
  return parts.filter(usable);
}

/** The logo to draw: the picture held by the media provider (already fetched), or, for a logo uploaded before that, the file on disk. */
export function resolveLocalLogoPath(logoUrl?: string | null): string | Buffer | null {
  const kept = cachedLogo(logoUrl);
  if (kept !== null) return kept;
  if (logoUrl?.startsWith('/') !== true) return null;
  const apiRoute = /^\/api\/company\/logo\/(logo-[a-z\d-]+\.(?:png|jpg|webp|svg))$/i.exec(logoUrl);
  const legacyPath = /^\/uploads\/company\/(logo-[a-z\d-]+\.(?:png|jpg|webp|svg))$/i.exec(logoUrl);
  const filename = apiRoute?.[1] ?? legacyPath?.[1];
  if (filename === undefined) return null;
  const absolute = path.join(process.cwd(), 'public', 'uploads', 'company', filename);
  return existsSync(absolute) ? absolute : null;
}

/**
 * Clear A4 tax / proforma invoice.
 * Tax invoice = posted (no payment instructions).
 * Proforma = quote-style with bank/payment details.
 */
export class PdfKitInvoiceAdapter implements InvoicePdfPort {
  readonly name = 'pdfkit';

  generate(payload: InvoicePayload, options: PrintOptions = A4_OPTIONS): Promise<Buffer> {
    if (isSlipPaper(options.paper)) {
      return renderSlipPdf(
        invoiceSlip(payload),
        options.paper,
        options.marks,
        payload.invoiceNumber,
      );
    }
    return new Promise((resolve, reject) => {
      const isProforma = payload.documentType !== 'tax_invoice';
      const isQuotation = payload.documentType === 'sales_quote';
      const isQuote = isQuotation || payload.quoteLayout === true;
      const layout = resolveDocumentLayouts(
        payload.company.documentLayouts,
        payload.company.invoiceFooterNote ?? '',
      )[isQuote ? 'quote' : 'invoice'];
      let title = usable(payload.documentTitle) ? payload.documentTitle.toUpperCase() : 'TAX INVOICE';
      let docLabel = 'Invoice No.';
      if (isQuotation) {
        title = 'SALES QUOTATION';
        docLabel = 'Quote No.';
      } else if (isProforma) {
        title = 'PROFORMA INVOICE';
        docLabel = 'Proforma No.';
      }

      const doc = new PDFDocument({
        size: pageSizePt(options.paper),
        margin: 0,
        bufferPages: true,
        info: {
          Title: `${title} ${payload.invoiceNumber}`,
          Author: payload.company.legalName,
          Subject: `${title} for order ${payload.orderNumber}`,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      doc.on('end', () => {
        resolve(Buffer.concat(chunks));
      });
      doc.on('error', reject);

      const PAGE_W = doc.page.width;
      const PAGE_H = doc.page.height;
      const M = Math.round(Math.min(42, PAGE_W * 0.07));
      const CONTENT_W = PAGE_W - M * 2;
      const primary = usable(payload.company.primaryColor) ? payload.company.primaryColor : '#111827';
      const accent = usable(payload.company.accentColor) ? payload.company.accentColor : '#4F46E5';
      const muted = '#6B7280';
      const ink = '#111827';
      const line = '#E5E7EB';
      const marks = options.marks.length === 0 ? [''] : options.marks;
      const stamp = markEachPage(doc);
      const drawCopy = (firstPage: number): void => {
        doc.rect(0, 0, PAGE_W, 6).fill(accent);

        let headerTop = 28;
        if (layout.headerText.trim() !== '' && layout.headerPosition === 'above_company') {
          doc
            .fillColor(ink)
            .font('Helvetica')
            .fontSize(8)
            .text(layout.headerText.trim(), M, 14, { width: CONTENT_W, lineGap: 2 });
          headerTop = Math.max(headerTop, doc.y + 8);
        }
        const leftW = CONTENT_W * 0.55;
        const rightW = CONTENT_W * 0.42;
        const rightX = M + CONTENT_W - rightW;

        let brandX = M;
        const logoPath = resolveLocalLogoPath(payload.company.logoUrl);
        if (logoPath !== null) {
          try {
            doc.image(logoPath, M, headerTop, { fit: [48, 48] });
            brandX = M + 56;
          } catch {
            // Fall back to text-only header if image decode fails
          }
        }

        doc
          .fillColor(primary)
          .font('Helvetica-Bold')
          .fontSize(16)
          .text(
            usable(payload.company.tradingName)
              ? payload.company.tradingName
              : payload.company.legalName,
            brandX,
            headerTop,
            {
              width: leftW - (brandX - M),
              lineGap: 2,
            },
          );

        if (usable(payload.company.tagline)) {
          doc
            .fillColor(muted)
            .font('Helvetica')
            .fontSize(8)
            .text(payload.company.tagline, brandX, doc.y + 2, {
              width: leftW - (brandX - M),
              lineBreak: false,
            });
        }

        let leftY = Math.max(doc.y + 6, logoPath !== null ? headerTop + 52 : doc.y + 4);
        doc.fillColor(muted).font('Helvetica').fontSize(8);
        const companyLines = nonEmpty([
          payload.company.legalName !== payload.company.tradingName
            ? payload.company.legalName
            : null,
          payload.company.streetAddress,
          [payload.company.city, payload.company.countyOrState, payload.company.postalCode]
            .filter(usable)
            .join(', '),
          payload.company.country,
          payload.company.locationLabel,
          labelled('Tel: ', payload.company.tel),
          labelled('Email: ', payload.company.email),
          labelled('Web: ', payload.company.website),
          labelled('KRA PIN: ', payload.company.kraPin),
        ]);

        for (const row of companyLines) {
          doc.text(row, M, leftY, { width: leftW, lineBreak: false });
          leftY += 11;
        }

        let rightY = headerTop;
        doc
          .fillColor(accent)
          .font('Helvetica-Bold')
          .fontSize(16)
          .text(title, rightX, rightY, { width: rightW, align: 'right', lineBreak: false });
        rightY += 24;

        const metaRows: [string, string][] = [
          [docLabel, payload.invoiceNumber],
          ...(isQuote ? [] : [['Order No.', payload.orderNumber] as [string, string]]),
          [
            'Issue Date',
            new Date(payload.issuedAt).toLocaleDateString('en-GB', {
              timeZone: businessTimeZone(),
            }),
          ],
          ...(isQuote
            ? [
                ...(usable(payload.validUntil)
                  ? [['Valid Until', payload.validUntil] as [string, string]]
                  : []),
                ...(usable(payload.customerReference)
                  ? [['Customer Reference', payload.customerReference] as [string, string]]
                  : []),
              ]
            : [
                ['Order status', payload.paymentStatus.replace(/_/g, ' ').toUpperCase()] as [
                  string,
                  string,
                ],
              ]),
          ['Currency', payload.currency],
        ];

        for (const [label, value] of metaRows) {
          doc
            .fillColor(muted)
            .font('Helvetica')
            .fontSize(8)
            .text(label, rightX, rightY, { width: rightW * 0.4, lineBreak: false });
          doc
            .fillColor(ink)
            .font('Helvetica-Bold')
            .fontSize(8)
            .text(value, rightX + rightW * 0.4, rightY, {
              width: rightW * 0.6,
              align: 'right',
              lineBreak: false,
            });
          rightY += 13;
        }

        let y = Math.max(leftY, rightY) + 14;
        if (layout.headerText.trim() !== '' && layout.headerPosition === 'below_company') {
          doc
            .fillColor(ink)
            .font('Helvetica')
            .fontSize(8)
            .text(layout.headerText.trim(), M, y, { width: CONTENT_W, lineGap: 2 });
          y = doc.y + 12;
        }
        doc
          .moveTo(M, y)
          .lineTo(M + CONTENT_W, y)
          .strokeColor(line)
          .lineWidth(1)
          .stroke();
        y += 16;

        const colGap = 18;
        const halfW = (CONTENT_W - colGap) / 2;
        const shipX = M + halfW + colGap;
        const blockTop = y;

        const showBillTo = !isQuote || payload.showBillingAddress !== false;
        if (showBillTo) {
          doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('BILL TO', M, blockTop, {
            width: halfW,
            lineBreak: false,
          });
        }
        if (!isQuote) {
          doc
            .fillColor(accent)
            .font('Helvetica-Bold')
            .fontSize(9)
            .text('SHIP TO', shipX, blockTop, { width: halfW, lineBreak: false });
        }

        let billY = blockTop + (showBillTo ? 14 : 0);
        let shipY = blockTop;

        if (showBillTo) {
          const billLines = nonEmpty([
            payload.billingInformation?.name ?? payload.customer.name,
            payload.billingInformation?.email ?? payload.customer.email,
            payload.billingInformation?.phone ?? payload.customer.phone,
            payload.billingInformation?.address ?? null,
            usable(payload.billingInformation?.taxId)
              ? `Tax PIN: ${payload.billingInformation.taxId}`
              : null,
          ]);
          doc.fillColor(ink).font('Helvetica-Bold').fontSize(10);
          doc.text(billLines[0] ?? '', M, billY, { width: halfW, lineBreak: false });
          billY += 13;
          doc.fillColor(muted).font('Helvetica').fontSize(8);
          for (const row of billLines.slice(1)) {
            doc.text(row, M, billY, { width: halfW, lineBreak: false });
            billY += 11;
          }
        }

        const shipLines = isQuote
          ? []
          : nonEmpty([
              payload.customer.name,
              payload.customer.shippingAddress.street,
              [
                payload.customer.shippingAddress.city,
                payload.customer.shippingAddress.countyOrState,
                payload.customer.shippingAddress.postalCode,
              ]
                .filter(usable)
                .join(', '),
              payload.customer.shippingAddress.country,
              payload.customer.phone,
            ]);
        if (!isQuote) {
          doc.fillColor(ink).font('Helvetica-Bold').fontSize(10);
          doc.text(shipLines[0] ?? '', shipX, shipY + 14, { width: halfW, lineBreak: false });
          shipY += 27;
          doc.fillColor(muted).font('Helvetica').fontSize(8);
          for (const row of shipLines.slice(1)) {
            doc.text(row, shipX, shipY, { width: halfW, lineBreak: false });
            shipY += 11;
          }
        }

        y = Math.max(billY, shipY) + 18;

        // Column widths follow the width of the paper, so the same table fits A4, A5 and anything wider than a slip.
        const colScale = CONTENT_W / 511;
        // Quantity, unit of measure and unit price are three columns of their own, in that order.
        const cols = {
          desc: { x: M, w: 234 * colScale },
          qty: { x: M + 234 * colScale, w: 42 * colScale },
          uom: { x: M + 276 * colScale, w: 48 * colScale },
          unit: { x: M + 324 * colScale, w: 84 * colScale },
          amount: { x: M + 408 * colScale, w: CONTENT_W - 408 * colScale },
        };

        const drawTableHeader = (atY: number) => {
          doc.rect(M, atY, CONTENT_W, 22).fill(primary);
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
          doc.text('DESCRIPTION', cols.desc.x + 6, atY + 7, {
            width: cols.desc.w - 8,
            lineBreak: false,
          });
          doc.text('QTY', cols.qty.x, atY + 7, {
            width: cols.qty.w,
            align: 'right',
            lineBreak: false,
          });
          doc.text('UNIT', cols.uom.x + 8, atY + 7, {
            width: cols.uom.w - 8,
            align: 'left',
            lineBreak: false,
          });
          doc.text('UNIT PRICE', cols.unit.x, atY + 7, {
            width: cols.unit.w,
            align: 'right',
            lineBreak: false,
          });
          doc.text('AMOUNT', cols.amount.x, atY + 7, {
            width: cols.amount.w - 6,
            align: 'right',
            lineBreak: false,
          });
          return atY + 22;
        };

        y = drawTableHeader(y);
        const footerReserve = isProforma ? 240 : 180;

        // One priced row of the table. `indent` pushes a section's own items in under its title.
        const drawRow = (
          row: {
            name: string;
            quantity: number;
            unit?: string | null;
            unitPrice: number;
            totalPrice: number;
          },
          index: number,
          indent = 0,
        ) => {
          doc.font('Helvetica').fontSize(8);
          const nameHeight = Math.max(
            12,
            doc.heightOfString(row.name, {
              width: cols.desc.w - 8 - indent,
            }),
          );
          const rowH = Math.max(22, nameHeight + 10);

          if (y + rowH > PAGE_H - footerReserve) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
            y = drawTableHeader(y);
          }

          if (index % 2 === 0) {
            doc.rect(M, y, CONTENT_W, rowH).fill('#F9FAFB');
          }

          const textY = y + 6;
          doc.fillColor(ink).font('Helvetica').fontSize(8);
          doc.text(row.name, cols.desc.x + 6 + indent, textY, {
            width: cols.desc.w - 8 - indent,
          });
          doc.text(String(row.quantity), cols.qty.x, textY, {
            width: cols.qty.w,
            align: 'right',
            lineBreak: false,
          });
          if (usable(row.unit))
            doc.text(row.unit, cols.uom.x + 8, textY, {
              width: cols.uom.w - 8,
              align: 'left',
              lineBreak: false,
            });
          doc.text(money(row.unitPrice, payload.currency), cols.unit.x, textY, {
            width: cols.unit.w,
            align: 'right',
            lineBreak: false,
          });
          doc.text(money(row.totalPrice, payload.currency), cols.amount.x, textY, {
            width: cols.amount.w - 6,
            align: 'right',
            lineBreak: false,
          });

          y += rowH;
        };

        for (const [index, item] of payload.items.entries()) {
          if (isQuote && item.kind === 'section') {
            const rowH = 38;
            if (y + rowH > PAGE_H - footerReserve) {
              doc.addPage();
              doc.rect(0, 0, PAGE_W, 6).fill(accent);
              y = drawTableHeader(28);
            }
            doc.rect(M, y, CONTENT_W, rowH).fill('#F3F4F6');
            doc
              .fillColor(primary)
              .font('Helvetica-Bold')
              .fontSize(10)
              .text(item.name, M + 8, y + 7, { width: CONTENT_W * 0.67, lineBreak: false });
            if (usable(item.sectionDescription)) {
              doc
                .fillColor(muted)
                .font('Helvetica')
                .fontSize(7)
                .text(item.sectionDescription, M + 8, y + 22, {
                  width: CONTENT_W * 0.67,
                  lineBreak: false,
                });
            }
            doc
              .fillColor(ink)
              .font('Helvetica-Bold')
              .fontSize(9)
              .text(
                money(item.sectionTotal ?? item.totalPrice, payload.currency),
                M + CONTENT_W * 0.67,
                y + 12,
                {
                  width: CONTENT_W * 0.3 - 8,
                  align: 'right',
                  lineBreak: false,
                },
              );
            y += rowH;
            // A section set to show its items lists them, indented, under its title and total.
            for (const [lineIndex, line] of (item.sectionLines ?? []).entries())
              drawRow(line, lineIndex + 1, 12);
            continue;
          }
          drawRow(item, index);
        }

        doc
          .moveTo(M, y)
          .lineTo(M + CONTENT_W, y)
          .strokeColor(line)
          .lineWidth(1)
          .stroke();
        y += 16;

        const totalsW = 220;
        const totalsX = M + CONTENT_W - totalsW;
        const totalLabel = isProforma ? 'Amount Payable' : 'Total Paid';
        const taxRows = payload.taxRows ?? [
          { label: payload.taxLabel ?? 'VAT (16%)', amount: payload.tax },
        ];
        const totals: { label: string; value: string; emph?: boolean }[] = [
          { label: 'Subtotal', value: money(payload.subtotal, payload.currency) },
          ...taxRows.map((r) => ({ label: r.label, value: money(r.amount, payload.currency) })),
          // With the tax in its parts, delivery is a line of the invoice (or has its own), so there is no shipping row to show.
          ...(payload.taxRows !== undefined && payload.shippingFee === 0
            ? []
            : [{ label: 'Shipping', value: money(payload.shippingFee, payload.currency) }]),
          { label: totalLabel, value: money(payload.totalAmount, payload.currency), emph: true },
        ];

        for (const row of totals) {
          if (row.emph === true) {
            doc.rect(totalsX - 8, y - 4, totalsW + 8, 22).fill(primary);
            doc
              .fillColor('#FFFFFF')
              .font('Helvetica-Bold')
              .fontSize(10)
              .text(row.label, totalsX, y + 2, { width: 100, lineBreak: false });
            doc.text(row.value, totalsX + 100, y + 2, {
              width: totalsW - 100,
              align: 'right',
              lineBreak: false,
            });
            y += 26;
          } else {
            doc
              .fillColor(muted)
              .font('Helvetica')
              .fontSize(9)
              .text(row.label, totalsX, y, { width: 100, lineBreak: false });
            doc
              .fillColor(ink)
              .font('Helvetica')
              .fontSize(9)
              .text(row.value, totalsX + 100, y, {
                width: totalsW - 100,
                align: 'right',
                lineBreak: false,
              });
            y += 14;
          }
        }

        y += 18;

        const customFooter = layout.footerText.trim();
        if (customFooter !== '' && layout.footerPosition === 'after_totals' && !isQuote) {
          if (y > PAGE_H - 120) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
          }
          doc.fillColor(muted).font('Helvetica').fontSize(8);
          doc.text(customFooter, M, y, { width: CONTENT_W, lineGap: 2 });
          y = doc.y + 10;
        }

        // Payment / bank instructions — proforma and quote documents.
        if (isQuote && usable(payload.paymentDetails)) {
          if (y > PAGE_H - 160) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
          }
          doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('PAYMENT DETAILS', M, y);
          y += 14;
          doc
            .fillColor(ink)
            .font('Helvetica')
            .fontSize(8)
            .text(payload.paymentDetails, M, y, { width: CONTENT_W });
          y = doc.y + 10;
        }
        if (isProforma && !isQuotation) {
          if (y > PAGE_H - 160) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
          }

          doc
            .fillColor(accent)
            .font('Helvetica-Bold')
            .fontSize(9)
            .text('PAYMENT DETAILS', M, y, { width: CONTENT_W, lineBreak: false });
          y += 14;

          const paymentLines = nonEmpty([
            `Preferred method: ${payload.paymentMethod.replace(/_/g, ' ')}`,
            usable(payload.paymentReference) ? `Reference: ${payload.paymentReference}` : null,
            usable(payload.company.bankName) ? `Bank: ${payload.company.bankName}` : null,
            usable(payload.company.bankAccountName)
              ? `Account name: ${payload.company.bankAccountName}`
              : null,
            usable(payload.company.bankAccountNumber)
              ? `Account number: ${payload.company.bankAccountNumber}`
              : null,
            usable(payload.company.bankBranch) ? `Branch: ${payload.company.bankBranch}` : null,
          ]);

          doc.fillColor(ink).font('Helvetica').fontSize(8);
          for (const row of paymentLines) {
            doc.text(row, M, y, { width: CONTENT_W, lineBreak: false });
            y += 11;
          }
          y += 10;
        }

        if (isQuote && usable(payload.paymentTerms)) {
          if (y > PAGE_H - 140) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
          }
          doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('PAYMENT TERMS', M, y);
          y += 13;
          doc
            .fillColor(ink)
            .font('Helvetica')
            .fontSize(8)
            .text(payload.paymentTerms, M, y, { width: CONTENT_W });
          y = doc.y + 10;
        }
        if (isQuote && usable(payload.termsAndConditions)) {
          if (y > PAGE_H - 140) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
            y = 28;
          }
          doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('TERMS & CONDITIONS', M, y);
          y += 13;
          doc
            .fillColor(ink)
            .font('Helvetica')
            .fontSize(7)
            .text(payload.termsAndConditions, M, y, { width: CONTENT_W, lineGap: 2 });
          y = doc.y + 10;
        }

        // The company's own footer stands in for the document's standard closing line, wherever it is placed.
        const footerAtBottom =
          customFooter !== '' && layout.footerPosition === 'page_bottom' && !isQuote;
        // A quotation carries its footer note in the strip at the foot of every page, to the left of the page number, instead of the company and document names.
        const footerInStrip = isQuote && customFooter !== '';
        let footerHeight = 0;
        if (footerAtBottom) {
          doc.font('Helvetica').fontSize(8);
          footerHeight = doc.heightOfString(customFooter, { width: CONTENT_W, lineGap: 2 });
          // The last page keeps its footer clear of what was written above it.
          if (y > PAGE_H - 48 - footerHeight - 8) {
            doc.addPage();
            doc.rect(0, 0, PAGE_W, 6).fill(accent);
          }
        }

        let footerNote =
          'This is a computer-generated tax invoice. Keep for your records and KRA compliance.';
        if (isQuotation) {
          footerNote =
            'This quotation is subject to the stated validity and terms. It is not a tax invoice or confirmation of payment.';
        } else if (isProforma) {
          footerNote =
            'This proforma invoice is a request for payment. It is not a tax invoice and does not confirm receipt of funds. The tax invoice is issued once the sale is confirmed.';
        }
        if (customFooter === '') {
          doc.fillColor(muted).font('Helvetica').fontSize(8);
          const invoiceNote = usable(payload.company.invoiceFooterNote)
            ? payload.company.invoiceFooterNote
            : footerNote;
          doc.text(isQuote ? footerNote : invoiceNote, M, y, {
            width: CONTENT_W,
            lineGap: 2,
          });
        }

        const pages = doc.bufferedPageRange();
        const copyPages = pages.count - firstPage;
        for (let i = firstPage; i < pages.count; i += 1) {
          doc.switchToPage(i);
          if (footerAtBottom) {
            doc
              .fillColor(muted)
              .font('Helvetica')
              .fontSize(8)
              .text(customFooter, M, PAGE_H - 46 - footerHeight, {
                width: CONTENT_W,
                lineGap: 2,
                height: footerHeight + 2,
              });
          }
          doc
            .moveTo(M, PAGE_H - 40)
            .lineTo(M + CONTENT_W, PAGE_H - 40)
            .strokeColor(line)
            .lineWidth(0.5)
            .stroke();
          doc
            .fillColor(muted)
            .font('Helvetica')
            .fontSize(7)
            .text(
              footerInStrip
                ? customFooter
                : [
                    payload.company.tradingName,
                    usable(payload.company.kraPin) ? `KRA PIN ${payload.company.kraPin}` : null,
                    title,
                  ]
                    .filter(Boolean)
                    .join('  ·  '),
              M,
              footerInStrip ? PAGE_H - 35 : PAGE_H - 30,
              footerInStrip
                ? { width: CONTENT_W * 0.74, height: 30, ellipsis: true }
                : { width: CONTENT_W * 0.7, lineBreak: false },
            );
          doc.text(`Page ${i - firstPage + 1} of ${copyPages}`, M, PAGE_H - 30, {
            width: CONTENT_W,
            align: 'right',
            lineBreak: false,
          });
        }
      };

      for (const [n, mark] of marks.entries()) {
        const firstPage = n === 0 ? 0 : doc.bufferedPageRange().count;
        stamp.begin(mark, n === 0);
        drawCopy(firstPage);
      }
      doc.end();
    });
  }
}
