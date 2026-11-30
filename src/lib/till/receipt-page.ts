/** The width of the receipt block on the page: all of a roll, but no wider than a till slip on a big sheet. */
export const receiptBlockMm = (widthMm: number): number => Math.min(Math.max(30, widthMm - 8), 100);

/** The `@page` rule: a sheet is named by both sides; a roll by its width and the length of what is printed, once measured. */
export function pageRule(widthMm: number, heightMm: number | null, measuredMm: number | null): string {
  const length = heightMm ?? measuredMm;
  return `@page { size: ${String(widthMm)}mm ${length === null ? 'auto' : `${String(Math.ceil(length))}mm`}; margin: 0; }`;
}

const PX_PER_MM = 96 / 25.4;

/**
 * Browsers print a roll on a normal page unless the page is given a length. The copies are measured as they will print and the
 * longest sets the length, so the print preview shows the paper the printer will really use. Does nothing for a sheet.
 */
export function fitPage(styleId: string, widthMm: number, heightMm: number | null): void {
  const style = document.getElementById(styleId);
  if (style === null || heightMm !== null) return;
  let tallest = 0;
  for (const copy of Array.from(document.querySelectorAll<HTMLElement>('.receipt-print'))) {
    const before = copy.style.cssText;
    copy.style.cssText = 'display:block;position:absolute;visibility:hidden;left:-9999px;top:0';
    tallest = Math.max(tallest, copy.getBoundingClientRect().height / PX_PER_MM);
    copy.style.cssText = before;
  }
  style.textContent = pageRule(widthMm, null, tallest > 0 ? tallest : null);
}
