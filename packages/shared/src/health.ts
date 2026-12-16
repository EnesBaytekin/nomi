import { z } from "zod";

/** GET /api/health (public). 200 when the database answers, otherwise 503 with status "error". */
export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "error"]),
  /** Server clock, UTC ms. */
  time: z.number().int(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
