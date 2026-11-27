import Link from 'next/link';
import { BookOpen, Headphones, ArrowRight } from 'lucide-react';

export default function FreeTierCard() {
  return <section className="rounded-2xl border border-[#c5a56a]/35 bg-[#1b1914] p-5 text-[#f5f2eb] sm:p-7" aria-label="Free collection">
    <p className="text-xs font-semibold uppercase tracking-widest text-[#e9bd73]">Free tier · Sign in to start</p>
    <h2 className="mt-3 text-2xl font-semibold">Stories for everyone.</h2>
    <p className="mt-3 max-w-2xl text-sm leading-6 text-[#b9b5ac]">Explore free English classics, read African stories in English and Tigrinya, and listen to story recordings. Create a free account. No subscription or card needed. Availability varies by edition and country.</p>
    <div className="mt-5 flex flex-wrap gap-3"><Link href="/free" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#c5a56a] px-4 text-sm font-semibold text-[#17130b]"><BookOpen size={17} />Read free<ArrowRight size={15} /></Link><Link href="/free?format=listen" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#c5a56a]/45 px-4 text-sm text-[#e9bd73]"><Headphones size={17} />Listen free</Link></div>
  </section>;
}
