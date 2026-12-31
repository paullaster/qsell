'use client';

import { useCallback } from 'react';
import { useFeedback } from '@/components/feedback/FeedbackProvider';

interface ToastInput {
  type: 'success' | 'warning' | 'error' | 'info';
  title: string;
  description?: string;
  message?: string;
}

/** Kept so the shop's existing calls keep working; the messages themselves are shown by the shared feedback system. */
export function useToast(): (toast: ToastInput) => void {
  const feedback = useFeedback();
  return useCallback((toast) => feedback[toast.type](toast.title, toast.description ?? toast.message), [feedback]);
}
