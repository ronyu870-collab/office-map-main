import { preparePitchJournal } from './draft-store';
import { packDraft } from './draft-packing';

self.onmessage = async ({ data }) => {
  const { id, type, input } = data;
  try {
    const result = type === 'journal' ? preparePitchJournal(input) : await packDraft(input);
    self.postMessage({ id, result });
  } catch {
    // Validation and size failures follow the same path as a disabled worker.
    self.postMessage({ id });
  }
};
