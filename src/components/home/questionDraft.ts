import { aiDraftForm } from '@/src/features/colliers-ai/client/drafts';

export function createQuestionDraft() {
  let text = '';
  const listeners = new Set<() => void>();
  return {
    form: aiDraftForm('new', 'home'),
    value: () => text,
    setValue(next: string) {
      text = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
