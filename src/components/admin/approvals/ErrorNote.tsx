import { Tell } from '@/components/feedback/Tell';

/** A problem with a step, told through the feedback system. */
export function ErrorNote({ message }: { message: string }) {
  return <Tell kind="error" title={message} />;
}
