import { z } from 'zod';

/**
 * Without this, Zod tries whether it may build its checks with `new Function`. The
 * Content-Security-Policy of the proxy forbids that, and a browser reports each try as a violation,
 * although nothing comes of it. Contracts read the setting when they are made, so `main.tsx` imports
 * this before anything else.
 */
z.config({ jitless: true });
