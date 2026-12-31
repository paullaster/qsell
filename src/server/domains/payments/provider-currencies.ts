/**
 * What a payment provider can carry (rule 29, point 7). Safaricom's M-Pesa moves Kenyan shillings and KCB's till and paybill notices are in
 * them: that is a fact of the provider, declared once, here. It is never used to fill in a currency that is missing from a document, and
 * this is the only file where a provider's currency is written. A provider that carries several (Pesapal, Jenga) declares none here: the
 * currency is the document's or the notice's own.
 */
export const DARAJA_CURRENCY = 'KES';
export const KCB_BUNI_CURRENCY = 'KES';
