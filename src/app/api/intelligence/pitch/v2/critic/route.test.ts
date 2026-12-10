// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { POST } from './route';

describe('critic endpoint session guard', () => {
  it('requires an authenticated session before reading or sending the deck', async () => {
    const fetchProvider = vi.spyOn(globalThis, 'fetch');
    const request = new Request('https://example.test/api/intelligence/pitch/v2/critic', { method: 'POST', body: 'unparsed' });
    try {
      const response = await POST(request);
      expect(response.status).toBe(401);
      expect(request.bodyUsed).toBe(false);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(fetchProvider).not.toHaveBeenCalled();
    } finally {
      fetchProvider.mockRestore();
    }
  });
});
