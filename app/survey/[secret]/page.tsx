import type { Metadata } from 'next';
import { SurveyForm } from '@/components/store/SurveyForm';

export const metadata: Metadata = { title: 'A few questions', robots: { index: false, follow: false } };

export default async function SurveyPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  return <SurveyForm secret={secret} />;
}
