import { AlertTriangle, CheckCircle2, Info, OctagonX, XCircle, type LucideIcon } from 'lucide-react';
import type { FeedbackKind } from '@/config/company-ui/feedback';

/** What each kind looks like. Colour is never the only sign: every kind also has its own icon and its own word. */
export const KIND_STYLE: Record<FeedbackKind, { Icon: LucideIcon; card: string; icon: string; label: string; bar: string }> = {
  success: { Icon: CheckCircle2, card: 'border-emerald-500/40 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/70 dark:text-emerald-50', icon: 'text-emerald-600 dark:text-emerald-400', label: 'text-emerald-800 dark:text-emerald-300', bar: 'bg-emerald-500' },
  info: { Icon: Info, card: 'border-sky-500/40 bg-sky-50 text-sky-950 dark:bg-sky-950/70 dark:text-sky-50', icon: 'text-sky-600 dark:text-sky-400', label: 'text-sky-800 dark:text-sky-300', bar: 'bg-sky-500' },
  warning: { Icon: AlertTriangle, card: 'border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/70 dark:text-amber-50', icon: 'text-amber-600 dark:text-amber-400', label: 'text-amber-900 dark:text-amber-300', bar: 'bg-amber-500' },
  error: { Icon: XCircle, card: 'border-rose-500/50 bg-rose-50 text-rose-950 dark:bg-rose-950/70 dark:text-rose-50', icon: 'text-rose-600 dark:text-rose-400', label: 'text-rose-800 dark:text-rose-300', bar: 'bg-rose-500' },
  fatal: { Icon: OctagonX, card: 'border-red-700/60 bg-red-50 text-red-950 dark:bg-red-950/80 dark:text-red-50', icon: 'text-red-700 dark:text-red-400', label: 'text-red-800 dark:text-red-300', bar: 'bg-red-700' },
};
