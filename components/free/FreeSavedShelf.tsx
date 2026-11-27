'use client';
import Link from 'next/link';
import { useWatchResource } from '@/components/watch/WatchUI';
import { freeTitle } from '@/lib/free/catalog';

export default function FreeSavedShelf(){
  const resource=useWatchResource<{entries:{id:string}[]}>('/api/free?view=library');
  const rows=resource.data?.entries||[];
  if(!rows.length)return resource.error?<p role="status" className="mt-6 text-sm">Your free collection could not be synced. <button type="button" onClick={resource.retry} className="underline">Retry</button></p>:null;
  return <section className="mt-9 rounded-2xl border border-[#c5a56a]/30 bg-[#1b1914] p-5 text-[#f5f2eb]"><h2 className="text-xl font-semibold">Your free collection</h2><p className="mt-2 text-sm text-[#b9b5ac]">Saved to your account. Continue reading or listening on another device.</p><ul className="mt-4 divide-y divide-white/10">{rows.filter(row=>freeTitle(row.id)).map(row=>{const title=freeTitle(row.id)!;return <li key={row.id}><Link href={`/free/${row.id}`} className="block min-h-12 py-3"><span dir="auto">{title.title}</span><span className="ml-3 text-xs text-[#e9bd73]">Free · {title.language}</span></Link></li>;})}</ul></section>;
}
