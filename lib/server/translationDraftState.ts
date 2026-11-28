import 'server-only';
import { WatchError } from './watchErrors';

export function checkTranslationDraftState(record: Record<string, unknown> | undefined, context: { draftEpoch: number; project?: unknown }, allowNew = false) {
  if ((record?.draftEpoch ?? 0) !== context.draftEpoch || (!record && !!context.project) || (record?.deletedAt && (!allowNew || record.cleanupComplete !== true))) {
    throw new WatchError(409, 'This draft was deleted or replaced. Reload saved translations before continuing.');
  }
}
