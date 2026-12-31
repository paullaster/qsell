'use client';

import { RouteError } from '@/components/feedback/RouteError';

export default function StoreError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError {...props} scope="shop" />;
}
