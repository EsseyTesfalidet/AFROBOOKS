import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import FreeReadGate from '@/components/free/FreeReadGate';
import { freeTitle } from '@/lib/free/catalog';

export const metadata: Metadata = { title: 'Free reader', robots: { index: false, follow: true } };
export const dynamic = 'force-dynamic';
export default async function FreeReadPage({ params }: { params: Promise<{ id: string }> }) {
  const title = freeTitle((await params).id); if (!title) notFound();
  return <FreeReadGate title={title}/>;
}
