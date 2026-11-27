'use client';
import { useMemo } from 'react';
import InAppReader from '@/components/reader/InAppReader';
import { useAuthStore } from '@/store/authStore';
import type { FreeTitle, FreeChapter } from '@/lib/free/catalog';
import type { Book } from '@/types/book';

const escape = (value: string) => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export default function FreeReader({ title, chapters }: { title: FreeTitle; chapters: FreeChapter[] }) {
  const uid = useAuthStore(state => state.firebaseUser?.uid || null);
  const content = useMemo(() => [...chapters, { id: 'credits', chapterNumber: chapters.length + 1, title: 'Credits and license', isPreview: true,
    content: `<p>${escape(title.attribution)}</p><p><a href="${escape(title.licenseUrl)}">${escape(title.license)}</a></p><p><a href="${escape(title.sourceUrl)}">Original edition and source</a></p>` }], [chapters, title]);
  const book = { id: `free-${title.id}`, title: title.title, authorName: title.author, language: title.language, genre: title.category, coverUrl: title.cover, chapterCount: content.length, price: 0 } as Book;
  return <InAppReader book={book} userId={uid} hasAccess publicChapters={content} backHref={`/free/${title.id}`} />;
}
