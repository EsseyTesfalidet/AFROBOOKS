import { redirect } from 'next/navigation';

export const metadata = { title: 'Translation studio — AfroNarra', robots: { index: false, follow: false } };

export default function TranslationStudioPage() {
  redirect('/admin/translations');
}
