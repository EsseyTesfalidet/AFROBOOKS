import type { FreeTitle } from '@/lib/free/catalog';

export default function FreeCredits({ title }: { title: FreeTitle }) {
  return <section className="mt-7 rounded-2xl border border-white/15 p-5 text-sm leading-7 text-[#b9b5ac]" aria-label="Credits and license">
    <h2 className="font-semibold text-[#f5f2eb]">Credits and license</h2><p className="mt-3">{title.attribution}</p>
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2"><a href={title.licenseUrl} target="_blank" rel="noopener noreferrer" className="text-[#e9bd73] underline">{title.license}</a><a href={title.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-[#e9bd73] underline">Original edition and source</a>{title.audioSourceUrl && <a href={title.audioSourceUrl} target="_blank" rel="noopener noreferrer" className="text-[#e9bd73] underline">Recording and narrator credits</a>}</div>
  </section>;
}
