import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import BuyerHeader from '@/components/buyer/BuyerHeader';
import FreeCredits from '@/components/free/FreeCredits';
import FreeListenButton from '@/components/free/FreeListenButton';
import { freeTitle } from '@/lib/free/catalog';
import { discoveryMetadata } from '@/lib/seo/discoveryMetadata';

type Props = { params: Promise<{ id: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const title = freeTitle((await params).id);
  return title ? discoveryMetadata(`${title.title} — Free ${title.language} ${title.category==='Classics'?'Book':'Story'}`, title.description, `/free/${title.id}`) : { title: 'Free title unavailable', robots: { index:false,follow:false } };
}
export default async function FreeTitlePage({ params }: Props) {
  const title = freeTitle((await params).id); if (!title) notFound();
  return <div className="app-canvas min-h-screen bg-[#10100f] text-[#f5f2eb]"><BuyerHeader /><main className="app-page mx-auto max-w-4xl px-5 py-8 sm:px-8"><Link href="/free" className="inline-flex min-h-11 items-center text-sm text-[#e9bd73]">← Free collection</Link><div className="mt-5 grid min-w-0 gap-7 sm:grid-cols-[180px_1fr]">{title.cover&&<img src={title.cover} alt={`Cover of ${title.title}`} className="mx-auto max-h-72 w-40 rounded-xl object-contain sm:w-full" />}<div className="min-w-0"><p className="text-xs uppercase tracking-widest text-[#e9bd73]">Free · {title.language} · {title.category}</p><h1 dir="auto" className="mt-4 break-words text-3xl font-semibold leading-tight sm:text-4xl">{title.title}</h1><p className="mt-3 text-[#e9bd73]">By {title.author}</p><p className="mt-5 text-sm leading-7 text-[#b9b5ac]">{title.description}</p><div className="mt-6 flex flex-wrap gap-3"><Link href={`/free/read/${title.id}`} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#c5a56a] px-5 font-semibold text-[#17130b]"><BookOpen size={18}/>Read free</Link>{title.hasAudio&&<FreeListenButton title={title}/>}</div><p className="mt-3 text-sm text-[#b9b5ac]">Sign in to read or listen. No payment card needed.</p>{title.regions.length>0&&<p className="mt-3 text-sm text-[#b9b5ac]">This edition is currently cleared for the United States.</p>}</div></div><FreeCredits title={title}/></main></div>;
}
