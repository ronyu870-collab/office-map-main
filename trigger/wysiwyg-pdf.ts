import { schemaTask } from '@trigger.dev/sdk';
import { printInput, printLocalChrome } from '../src/lib/pdf/wysiwygPdf';

export const wysiwygPrint = schemaTask({
  id: 'wysiwyg-pdf', schema: printInput, maxDuration: 90,
  retry: { maxAttempts: 2 }, queue: { concurrencyLimit: 2 },
  run: async ({ html }) => ({ base64: (await printLocalChrome(html, true)).toString('base64') }),
});
