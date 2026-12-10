'use client';

import { useEffect, useState } from 'react';
import { configuredMediaPrefix } from './urls';
import { loadMediaCatalog, mediaSnapshot } from './catalog';

export function useMediaCatalog(enabled = true) {
  const [assets, setAssets] = useState(mediaSnapshot);
  useEffect(() => {
    if (!enabled || !configuredMediaPrefix()) return;
    let active = true;
    const refresh = () => {
      void loadMediaCatalog().then(result => { if (active) setAssets(result); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [enabled]);
  return assets;
}
