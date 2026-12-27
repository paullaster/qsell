/** When a customer's return is credited: once the goods are counted back in, or as the return is accepted. */
export const RETURN_CREDIT_TIMINGS = ['when_goods_counted', 'on_acceptance'] as const;
export type ReturnCreditTiming = (typeof RETURN_CREDIT_TIMINGS)[number];
export const DEFAULT_RETURN_CREDIT_TIMING: ReturnCreditTiming = 'when_goods_counted';

export const RETURN_CREDIT_CHOICES: readonly { id: ReturnCreditTiming; label: string }[] = [
  { id: 'when_goods_counted', label: 'Once the goods are counted back in' },
  { id: 'on_acceptance', label: 'As soon as the return is accepted' },
];

export const isReturnCreditTiming = (value: unknown): value is ReturnCreditTiming =>
  typeof value === 'string' && (RETURN_CREDIT_TIMINGS as readonly string[]).includes(value);
