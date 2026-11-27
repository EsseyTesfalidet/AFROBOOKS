import type { Metadata } from 'next';
import BuyerHeader from '@/components/buyer/BuyerHeader';
import FreeCatalog from '@/components/free/FreeCatalog';
import { discoveryMetadata } from '@/lib/seo/discoveryMetadata';

export const metadata: Metadata = discoveryMetadata('Free African Stories, Classics & Audiobooks', 'Explore free African picture stories in English and Tigrinya, classic fables and free audiobook recordings on AfroNarra.', '/free');
export default async function FreePage({ searchParams }: { searchParams: Promise<{ format?: string }> }) {
  const { format } = await searchParams;
  return <div className="app-canvas min-h-screen bg-[#10100f] text-[#f5f2eb]"><BuyerHeader /><main className="app-page mx-auto max-w-6xl px-5 py-8 sm:px-8"><p className="text-xs font-semibold uppercase tracking-widest text-[#e9bd73]">Free tier · $0</p><h1 className="mt-3 text-4xl font-semibold tracking-tight">A story is a good place to start.</h1><p className="mt-4 max-w-2xl text-sm leading-7 text-[#b9b5ac]">Illustrated African stories, classics and audiobooks. Sign in for full access to the available free editions, with no subscription, checkout or payment card. Each title keeps its original creators and license credits.</p><FreeCatalog key={format || 'all'} initialFormat={format} /><p className="mt-8 text-sm leading-6 text-[#b9b5ac]">Some classic editions are currently cleared only for the United States. Availability is shown on each title. These are openly licensed or public-domain editions, separate from creators’ paid releases.</p></main></div>;
}
