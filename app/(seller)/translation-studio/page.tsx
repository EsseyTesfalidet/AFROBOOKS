import SellerHeader from '@/components/seller/SellerHeader';
import TranslationStudio from '@/components/translations/TranslationStudio';

export const metadata = { title: 'Translation studio — AfroNarra', robots: { index: false, follow: false } };

export default function TranslationStudioPage() {
  return <div className="app-canvas min-h-screen bg-[#10100f] text-[var(--app-text,#f5f2eb)]"><SellerHeader /><TranslationStudio /></div>;
}
