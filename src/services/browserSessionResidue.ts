import { clearQuestionHandoffs } from '@/src/features/colliers-ai/client/drafts';
import { getProposalDraftStorage, migrateLegacyProposalDraft } from '@/src/lib/intelligence/proposalDraftStorage';

/** Remove tab-local session state while leaving account-owned recovery drafts alone. */
export function clearBrowserSessionResidue() {
  clearQuestionHandoffs();
  try {
    sessionStorage.removeItem('__impersonation_state');
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith('trusted-query:last:')) sessionStorage.removeItem(key);
    }
  } catch { /* Storage is optional. */ }
  try {
    const storage = getProposalDraftStorage();
    if (storage) migrateLegacyProposalDraft(storage);
  } catch { /* Preserve the previous draft if migration cannot write. */ }
}
