import { Loader2 } from 'lucide-react';

/** A small turning mark. It does not turn for people who asked for less motion. */
export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <Loader2 aria-hidden className={`${className} animate-spin motion-reduce:animate-none`} />;
}
