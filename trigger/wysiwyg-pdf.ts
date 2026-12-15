import { metadata, queue, schemaTask } from '@trigger.dev/sdk';
import { z } from 'zod';
import { printInput, printLocalChrome } from '../src/lib/pdf/wysiwygPdf';
import { PITCH_PDF_TASK } from '../src/lib/pitch-v2/pdf-export-protocol';
import { printPitchDeck } from '../src/lib/pitch-v2/print-slides';
import { pitchDeckSchema } from '../src/lib/pitch-v2/types';

const pdfQueue = queue({ name: 'wysiwyg-pdf', concurrencyLimit: 2 });

export const wysiwygPrint = schemaTask({
  id: 'wysiwyg-pdf', schema: printInput, maxDuration: 90,
  retry: { maxAttempts: 2 }, queue: pdfQueue,
  run: async ({ html }) => ({ base64: (await printLocalChrome(html, true)).toString('base64') }),
});

export const pitchWysiwygPrint = schemaTask({
  id: PITCH_PDF_TASK,
  schema: z.strictObject({ deck: pitchDeckSchema, edition: z.enum(['internal', 'client']) }),
  maxDuration: 300,
  retry: { maxAttempts: 2 },
  queue: pdfQueue,
  run: async ({ deck, edition }) => {
    metadata.set('completed', 0);
    const bytes = await printPitchDeck(deck, { edition }, {
      container: true,
      onProgress: async completed => {
        metadata.set('completed', completed);
        await metadata.flush().catch(() => undefined);
      },
    });
    return { base64: Buffer.from(bytes).toString('base64') };
  },
});
