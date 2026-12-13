/** The warehouse reports, by code, with the question each answers. Shared by the server and the screen. */

export const BIN_REPORT_CODES = ['stock_by_bin', 'expiry_ageing', 'bin_utilisation', 'put_away_performance', 'pick_performance', 'count_accuracy', 'slotting', 'shrinkage', 'lot_trace', 'putaway_overrides', 'bin_ledger', 'unsellable_stock', 'idle_stock', 'job_lists'] as const;
export type BinReportCode = (typeof BIN_REPORT_CODES)[number];
export const isBinReportCode = (v: unknown): v is BinReportCode => typeof v === 'string' && (BIN_REPORT_CODES as readonly string[]).includes(v);

export const BIN_REPORT_WORDS: Record<BinReportCode, { title: string; question: string }> = {
  stock_by_bin: { title: 'Stock by bin', question: 'What is in each bin, zone or class of bin, and how much of it is not for sale?' },
  expiry_ageing: { title: 'Expiry ageing', question: 'How much stock expires within 30, 60 and 90 days, and what is it worth?' },
  bin_utilisation: { title: 'Bin utilisation', question: 'How full is each zone, which bins are empty, and which are over their capacity?' },
  put_away_performance: { title: 'Put-away performance', question: 'How long does it take to put goods away, and how often is the suggested bin not used?' },
  pick_performance: { title: 'Pick performance', question: 'How many lines does each person pick, and how many come up short?' },
  count_accuracy: { title: 'Count accuracy', question: 'Which bins and which counters have the most differences?' },
  slotting: { title: 'Slotting suggestions', question: 'Which fast sellers sit far from dispatch, and which slow ones sit near it?' },
  shrinkage: { title: 'Shrinkage', question: 'Where and by whom is stock being written down?' },
  lot_trace: { title: 'Batch trace', question: 'Where did a batch come from, where did it go, and where is it now?' },
  putaway_overrides: { title: 'Put-away overrides', question: 'When was goods put in a different bin than the one suggested, by whom, and why?' },
  bin_ledger: { title: 'Bin ledger', question: 'Every change of what is in a bin, in order, for a period.' },
  unsellable_stock: { title: 'Stock that cannot be sold', question: 'What is in the bins but cannot be sold, why, and what is it worth?' },
  idle_stock: { title: 'Stock that has not moved', question: 'Which bins hold stock that nobody has touched for a long time?' },
  job_lists: { title: 'Warehouse work', question: 'Which job lists are open or were made in a period, who has them, and how far along are they?' },
};

