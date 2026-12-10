const bucketPath = '/storage/v1/object/public/colliers-media-library/';
const snapshotOrigin = 'https://qhgxougfzzmgqjzzwudf.supabase.co';

export const snapshotMediaPrefix = snapshotOrigin + bucketPath;

export function configuredMediaPrefix() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  // Only hosted Supabase project origins are trusted for server-side requests.
  return url && /^https:\/\/[a-z0-9]+\.supabase\.co(?![\s\S])/.test(url) ? url + bucketPath : undefined;
}

export function isMediaImagePath(path: string) {
  return /^(?:[a-z\d_-]+\/)*[a-z\d_-]+\.(?:webp|jpe?g|png)(?![\s\S])/i.test(path);
}

export function isMediaImageUrl(url: string, prefix?: string) {
  return (prefix ? [prefix] : [configuredMediaPrefix(), snapshotMediaPrefix]).some(
    base => base && url.startsWith(base) && isMediaImagePath(url.slice(base.length)),
  );
}
