import { parseStructuredJson } from '../shared-intelligence/models/structuredJson.ts';

export function parseModelJson(content) {
  if (typeof content !== 'string') return null;
  try { return parseStructuredJson(content); }
  catch { return null; }
}
