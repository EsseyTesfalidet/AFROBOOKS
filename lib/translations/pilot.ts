import pilot from '@/content/free-library/translation-pilot.json';
import { freeTitle } from '@/lib/free/catalog';

export const TRANSLATION_TITLES = pilot.candidates.flatMap(candidate => {
  const title = freeTitle(candidate.sourceId);
  // This pilot accepts only the reviewed, globally licensed English originals.
  return title && title.language === 'English' && !title.regions.length && title.license === 'CC BY 3.0' ? [title] : [];
});
