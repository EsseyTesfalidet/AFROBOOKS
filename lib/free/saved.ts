import { authenticatedPost } from '@/lib/firebase/request';
import { useAuthStore } from '@/store/authStore';
import type { ReadingProgress } from '@/types/order';

export function saveFreeProgress(uid: string, id: string, progress: Partial<ReadingProgress> | { seconds: number }) {
  if (useAuthStore.getState().firebaseUser?.uid !== uid) return Promise.reject(new Error('Your account changed.'));
  return authenticatedPost('/api/free', { id, expectedUid: uid, progress });
}
