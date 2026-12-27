'use client';

import { createContext } from 'react';

// Public shares also render outside the app. Inside it, keep analytics and
// customer actions off until the authenticated projection has been checked.
export const ShareReadOnlyContext = createContext(false);
