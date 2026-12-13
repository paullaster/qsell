import PDFDocument from 'pdfkit';
import { labelled, orElse, usable } from '@/lib/values';
import type { ReceiptDocument } from '@/server/domains/finance/receivables/receipt-document';
import { resolveLocalLogoPath } from './pdfkit-invoice.adapter';
import { resolveDocumentLayouts } from '@/lib/document-layouts';
import { A4_OPTIONS, markEachPage, pageSizePt, type PrintOptions } from './print-options';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

const money = (amount: string, currency: string): string =>
  `${currency} ${Number(amount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** An amount in a table cell: the currency is in the column heading. */
const num = (amount: string): string =>
  Number(amount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const nonEmpty = (parts: (string | null | undefined)[]): string[] =>
  parts.filter(usable);

/** A clear A4 payment receipt, drawn from a plain {@link ReceiptDocument}; pure apart from reading the logo file. */
export function renderReceiptPdf(
  receipt: ReceiptDocument,
  generatedOn: string,
  options: PrintOptions = A4_OPTIONS,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const { company } = receipt;
    const layout = resolveDocumentLayouts(
      company.documentLayouts,
      company.invoiceFooterNote ?? '',
    ).receipt;
    const doc = new PDFDocument({
      size: pageSizePt(options.paper),
      margin: 0,
      info: {
        Title: `Receipt ${receipt.number}`,
        Author: company.legalName,
        Subject: `Payment received from ${receipt.customer.name}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;
    const H = doc.page.height;
    // Narrower paper keeps a proportionate margin instead of the full A4 one.
    const M = Math.round(Math.min(42, W * 0.07));
    const CW = W - M * 2;
    const primary = usable(company.primaryColor) ? company.primaryColor : INK;
    const accent = usable(company.accentColor) ? company.accentColor : '#4F46E5';
    const reversed = receipt.status === 'reversed';

    const bar = () => doc.rect(0, 0, W, 6).fill(accent);
    const marks = options.marks.length === 0 ? [''] : options.marks;
    const stamp = markEachPage(doc);
    const drawCopy = () => {
      bar();

      let headerY = 28;
      if (layout.headerText.trim() !== '' && layout.headerPosition === 'above_company') {
        doc
          .fillColor(INK)
          .font('Helvetica')
          .fontSize(8)
          .text(layout.headerText.trim(), M, 14, { width: CW });
        headerY = Math.max(headerY, doc.y + 8);
      }

      // Company, left; the document title and numbers, right.
      let brandX = M;
      const logo = resolveLocalLogoPath(company.logoUrl);
      if (logo !== null) {
        try {
          doc.image(logo, M, headerY, { fit: [48, 48] });
          brandX = M + 56;
        } catch {
          // A logo that cannot be decoded is left out; the name still heads the page.
        }
      }
      const leftW = CW * 0.55;
      doc
        .fillColor(primary)
        .font('Helvetica-Bold')
        .fontSize(16)
        .text(orName(company), brandX, headerY, { width: leftW - (brandX - M) });
      let leftY = Math.max(doc.y + 6, logo === null ? 0 : headerY + 52);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8);
      for (const row of nonEmpty([
        company.legalName !== company.tradingName ? company.legalName : null,
        company.streetAddress,
        [company.city, company.countyOrState, company.postalCode].filter(usable).join(', '),
        company.country,
        labelled('Tel: ', orElse(company.tel, company.phone)),
        labelled('Email: ', company.email),
        labelled('KRA PIN: ', company.kraPin),
      ])) {
        doc.text(row, M, leftY, { width: leftW, lineBreak: false });
        leftY += 11;
      }

      const rightW = CW * 0.4;
      const rightX = M + CW - rightW;
      doc
        .fillColor(accent)
        .font('Helvetica-Bold')
        .fontSize(Math.round(18 * Math.min(1, W / 595)))
        .text('PAYMENT RECEIPT', rightX, headerY, {
          width: rightW,
          align: 'right',
          lineBreak: false,
        });
      let rightY = headerY + 28;
      for (const [label, value] of [
        ['Receipt No.', receipt.number],
        ['Payment date', receipt.paymentDate],
        ['Posted on', receipt.postingDate],
      ] as [string, string][]) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(8)
          .text(label, rightX, rightY, { width: rightW * 0.45, lineBreak: false });
        doc
          .fillColor(INK)
          .font('Helvetica-Bold')
          .text(value, rightX + rightW * 0.45, rightY, {
            width: rightW * 0.55,
            align: 'right',
            lineBreak: false,
          });
        rightY += 13;
      }

      let y = Math.max(leftY, rightY) + 14;
      if (layout.headerText.trim() !== '' && layout.headerPosition === 'below_company') {
        doc
          .fillColor(INK)
          .font('Helvetica')
          .fontSize(8)
          .text(layout.headerText.trim(), M, y, { width: CW, lineGap: 2 });
        y = doc.y + 12;
      }
      doc
        .moveTo(M, y)
        .lineTo(M + CW, y)
        .strokeColor(LINE)
        .lineWidth(1)
        .stroke();
      y += 18;

      // Received from, and the amount in a box.
      doc
        .fillColor(accent)
        .font('Helvetica-Bold')
        .fontSize(9)
        .text('RECEIVED FROM', M, y, { lineBreak: false });
      doc
        .fillColor(INK)
        .font('Helvetica-Bold')
        .fontSize(12)
        .text(receipt.customer.name, M, y + 14, { width: CW * 0.5 });
      const customerNo = labelled('Customer ', receipt.customer.number);
      if (customerNo !== null) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(8)
          .text(customerNo, M, doc.y + 2, { width: CW * 0.5, lineBreak: false });
      }
      const boxW = CW * 0.4;
      doc.roundedRect(M + CW - boxW, y - 2, boxW, 52, 4).fill('#F3F4F6');
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(8)
        .text('AMOUNT RECEIVED', M + CW - boxW + 12, y + 6, { lineBreak: false });
      doc
        .fillColor(INK)
        .font('Helvetica-Bold')
        .fontSize(17)
        .text(money(receipt.amount, receipt.currency), M + CW - boxW + 12, y + 20, {
          width: boxW - 24,
          lineBreak: false,
        });
      y = Math.max(doc.y, y + 52) + 20;

      // Facts about the payment.
      const facts: [string, string][] = [
        ['Payment method', receipt.method],
        ...(usable(receipt.reference) ? [['Reference', receipt.reference] as [string, string]] : []),
        ...(usable(receipt.payer) ? [['Paid by', receipt.payer] as [string, string]] : []),
        ...(receipt.cheque === null
          ? []
          : [
              [
                'Cheque',
                nonEmpty([
                  `No. ${receipt.cheque.number}`,
                  receipt.cheque.bank,
                  receipt.cheque.drawer,
                  receipt.cheque.date,
                ]).join(' · '),
              ] as [string, string],
            ]),
        ...(receipt.rate === null
          ? []
          : [
              ['Exchange rate', `1 ${receipt.currency} = ${receipt.rate} (base currency)`] as [
                string,
                string,
              ],
            ]),
        ...(usable(receipt.narration) ? [['Note', receipt.narration] as [string, string]] : []),
        ...(usable(receipt.receivedBy)
          ? [['Received by', receipt.receivedBy] as [string, string]]
          : []),
      ];
      for (const [label, value] of facts) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(9)
          .text(label, M, y, { width: 110, lineBreak: false });
        doc
          .fillColor(INK)
          .font('Helvetica')
          .fontSize(9)
          .text(value, M + 120, y, { width: CW - 120 });
        y = Math.max(doc.y, y + 12) + 5;
      }

      // What the payment settled.
      y += 8;
      doc
        .fillColor(accent)
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(receipt.isDeposit ? 'ADVANCE PAYMENT' : 'ITEMS PAID FOR', M, y, { lineBreak: false });
      y += 14;
      if (receipt.isDeposit) {
        doc
          .fillColor(INK)
          .font('Helvetica')
          .fontSize(9)
          .text(
            'Kept on the customer’s account as an advance, to be used on later purchases.',
            M,
            y,
            { width: CW },
          );
        y = doc.y + 6;
      } else if (receipt.items.length === 0) {
        doc
          .fillColor(INK)
          .font('Helvetica')
          .fontSize(9)
          .text('Not applied to an invoice yet; held on the customer’s account.', M, y, {
            width: CW,
          });
        y = doc.y + 6;
      } else {
        // Item, quantity, unit of measure, unit price and amount, as on any invoice or sales receipt. No invoice or order number is printed.
        const col = { qty: CW * 0.44, uom: CW * 0.55, price: CW * 0.68, amount: CW * 0.84 };
        const head = () => {
          doc.rect(M, y, CW, 20).fill(primary);
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
          doc.text('ITEM', M + 8, y + 6, { lineBreak: false });
          doc.text('QTY', M + col.qty, y + 6, {
            width: CW * 0.11 - 8,
            align: 'right',
            lineBreak: false,
          });
          doc.text('UNIT', M + col.uom, y + 6, {
            width: CW * 0.13 - 8,
            align: 'left',
            lineBreak: false,
          });
          doc.text(W < 500 ? 'PRICE' : `PRICE (${receipt.currency})`, M + col.price, y + 6, {
            width: CW * 0.16 - 8,
            align: 'right',
            lineBreak: false,
          });
          doc.text(W < 500 ? 'AMOUNT' : `AMOUNT (${receipt.currency})`, M + col.amount, y + 6, {
            width: CW * 0.16 - 8,
            align: 'right',
            lineBreak: false,
          });
          y += 20;
        };
        const room = (needed: number) => {
          if (y + needed > H - 120) {
            doc.addPage();
            bar();
            y = 30;
            head();
          }
        };
        head();
        for (const [i, item] of receipt.items.entries()) {
          doc.font('Helvetica').fontSize(9);
          const itemW = CW * 0.44 - 16;
          const height = Math.max(doc.heightOfString(item.description, { width: itemW }), 11) + 10;
          room(height);
          if (i % 2 === 0) doc.rect(M, y, CW, height).fill('#F9FAFB');
          doc.fillColor(INK).text(item.description, M + 8, y + 5, { width: itemW });
          doc.text(item.quantity, M + col.qty, y + 5, {
            width: CW * 0.11 - 8,
            align: 'right',
            lineBreak: false,
          });
          doc.text(item.unit, M + col.uom, y + 5, {
            width: CW * 0.13 - 8,
            align: 'left',
            lineBreak: false,
          });
          doc.text(item.unitPrice === null ? '' : num(item.unitPrice), M + col.price, y + 5, {
            width: CW * 0.16 - 8,
            align: 'right',
            lineBreak: false,
          });
          doc.text(num(item.amount), M + col.amount, y + 5, {
            width: CW * 0.16 - 8,
            align: 'right',
            lineBreak: false,
          });
          y += height;
        }
        if (receipt.moreItems > 0) {
          room(14);
          doc
            .fillColor(MUTED)
            .font('Helvetica-Oblique')
            .fontSize(8)
            .text(
              `and ${String(receipt.moreItems)} more ${receipt.moreItems === 1 ? 'item' : 'items'} (included in the total)`,
              M + 8,
              y + 4,
              { lineBreak: false },
            );
          y += 16;
        }
        doc
          .moveTo(M, y)
          .lineTo(M + CW, y)
          .strokeColor(LINE)
          .lineWidth(1)
          .stroke();
        y += 10;

        // Totals, right-aligned under the amount column.
        const balance = Number(receipt.itemsTotal) - Number(receipt.applied);
        const totals: [string, string, boolean][] = [
          ['Total of items', money(receipt.itemsTotal, receipt.currency), false],
          ['Amount received', money(receipt.applied, receipt.currency), true],
          ...(balance > 0.004
            ? [
                [
                  'Not covered by this receipt',
                  money(balance.toFixed(2), receipt.currency),
                  false,
                ] as [string, string, boolean],
              ]
            : []),
        ];
        room(totals.length * 16 + 10);
        for (const [label, value, strong] of totals) {
          doc
            .fillColor(strong ? INK : MUTED)
            .font(strong ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(strong ? 10 : 9);
          doc.text(label, M + CW * 0.5, y, { width: CW * 0.28, lineBreak: false });
          doc.text(value, M + CW * 0.78, y, {
            width: CW * 0.22 - 8,
            align: 'right',
            lineBreak: false,
          });
          y += 16;
        }
        y += 6;
      }
      if (Number(receipt.unapplied) > 0 && !receipt.isDeposit) {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(9)
          .text(
            `Not yet applied to an invoice: ${money(receipt.unapplied, receipt.currency)}`,
            M,
            y,
            { width: CW },
          );
      }

      if (layout.footerText.trim() !== '' && layout.footerPosition === 'after_totals') {
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(8)
          .text(layout.footerText.trim(), M, y + 12, { width: CW, lineGap: 2 });
      }

      // Footer.
      const footerY = H - 78;
      doc
        .moveTo(M, footerY)
        .lineTo(M + CW, footerY)
        .strokeColor(LINE)
        .lineWidth(1)
        .stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(8);
      const receiptFooter =
        layout.footerText.trim() !== '' && layout.footerPosition === 'page_bottom'
          ? layout.footerText.trim()
          : (company.invoiceFooterNote ?? 'Thank you for your payment.');
      doc.text(receiptFooter, M, footerY + 10, { width: CW });
      doc.text(
        `This receipt was produced by ${orName(company)} on ${generatedOn}. Keep it as proof of payment.`,
        M,
        H - 40,
        { width: CW, lineBreak: false },
      );

      if (reversed) {
        // A reversed receipt is no longer proof of payment, and must say so on its face.
        doc.save();
        doc.rotate(-30, { origin: [W / 2, H / 2] });
        doc
          .fillColor('#B91C1C')
          .opacity(0.18)
          .font('Helvetica-Bold')
          .fontSize(90)
          .text('REVERSED', 0, H / 2 - 45, { width: W, align: 'center', lineBreak: false });
        doc.restore();
        doc
          .fillColor('#B91C1C')
          .opacity(1)
          .font('Helvetica-Bold')
          .fontSize(9)
          .text(
            `THIS RECEIPT WAS REVERSED${usable(receipt.reversedOn) ? ` ON ${receipt.reversedOn}` : ''} AND IS NO LONGER VALID AS PROOF OF PAYMENT.`,
            M,
            footerY - 18,
            { width: CW, lineBreak: false },
          );
      }
    };
    for (const [i, mark] of marks.entries()) {
      stamp.begin(mark, i === 0);
      drawCopy();
    }
    doc.end();
  });
}

const orName = (c: ReceiptDocument['company']): string =>
  usable(c.tradingName) ? c.tradingName : c.legalName;
