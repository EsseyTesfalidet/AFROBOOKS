// The server permits a 45-second model call inside a 60-second route. Give the
// response time to arrive without changing ordinary request/payment deadlines.
export const TRANSLATION_AI_REQUEST_TIMEOUT_MS = 75_000;

export interface TranslationProgress {
  project: { cursor: number; leaseUntil?: number } | null;
}
export async function reconcileTranslationSection<T extends TranslationProgress>(options: {
  expectedCursor: number;
  read: () => Promise<T>;
  shouldRead: () => boolean;
  shouldWait: () => boolean;
  onWaiting?: () => void;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
  maxWaitMs?: number;
}): Promise<{ state: T; advanced: boolean } | null> {
  const now = options.now || Date.now;
  const delay = options.delay || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
  const deadline = now() + (options.maxWaitMs ?? 125_000);
  while (options.shouldRead()) {
    const state = await options.read();
    if (!options.shouldRead()) return null;
    if ((state.project?.cursor || 0) > options.expectedCursor) return { state, advanced: true };
    if (!options.shouldWait() || !state.project?.leaseUntil || state.project.leaseUntil <= now() || now() >= deadline) return { state, advanced: false };
    options.onWaiting?.();
    await delay(Math.min(2000, deadline - now()));
  }
  return null;
}
