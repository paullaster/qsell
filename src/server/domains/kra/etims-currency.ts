/**
 * The currency KRA's eTIMS takes (rule 29, point 7): an invoice is signed in it, so an invoice in another currency waits for an exchange
 * rate to it. A fact of the Kenyan authority, declared once, here; never used to fill in a missing currency.
 */
export const ETIMS_CURRENCY = 'KES';
