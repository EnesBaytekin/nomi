import type { ErrorDetail } from "@nomi/shared";
import type { ZodError, ZodType, z } from "zod";
import { AppError } from "../errors.js";

export function zodDetails(error: ZodError): ErrorDetail[] {
  return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Parses `data` with a shared Zod schema; throws AppError(VALIDATION_ERROR) with field details. */
export function parseWith<S extends ZodType>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new AppError("VALIDATION_ERROR", { details: zodDetails(r.error) });
  return r.data;
}

interface RequestParts {
  body: unknown;
  query: unknown;
  params: unknown;
}

/** Usage: `const body = parseBody(CreateExpenseRequestSchema, req)`. */
export const parseBody = <S extends ZodType>(schema: S, req: RequestParts) => parseWith(schema, req.body ?? {});
export const parseQuery = <S extends ZodType>(schema: S, req: RequestParts) => parseWith(schema, req.query ?? {});
export const parseParams = <S extends ZodType>(schema: S, req: RequestParts) => parseWith(schema, req.params ?? {});
