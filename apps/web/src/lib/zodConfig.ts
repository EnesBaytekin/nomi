import { z } from "zod";

// The strict CSP has no 'unsafe-eval'. Zod's eval-based fast path probes `new Function`, which logs a CSP violation,
// so switch it off. This module must be the first import of main.tsx: schemas read the flag when they are created.
z.config({ jitless: true });
