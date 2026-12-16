import { parseStructuredJson } from '../shared-intelligence/models/structuredJson';

export function parsePitchProviderJson(text: string): unknown {
  const value = parseStructuredJson(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('Missing JSON object');
  return value;
}
