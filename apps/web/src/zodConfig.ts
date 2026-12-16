import { z } from "zod";

/**
 * Must be the first import of the entry module: schemas probe `new Function` when they are created, and under
 * our strict CSP (no 'unsafe-eval') that probe is reported as a CSP violation even though it is caught.
 */
z.config({ jitless: true });
