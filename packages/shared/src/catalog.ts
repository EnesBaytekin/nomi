import { z } from "zod";
import { HexColorSchema, IdSchema } from "./common.js";

export const CategoryKindSchema = z.enum(["spending", "investment", "income"]);
export type CategoryKind = z.infer<typeof CategoryKindSchema>;

const nameSchema = z.string().trim().min(1).max(40);
const iconSchema = z.string().trim().min(1).max(16);
const sortOrderSchema = z.number().int().min(0).max(100_000);

export const CategorySchema = z.object({
  id: IdSchema,
  name: z.string(),
  color: z.string(),
  sortOrder: z.number().int(),
  kind: CategoryKindSchema,
});
export type Category = z.infer<typeof CategorySchema>;

/** GET /api/categories (ordered by sortOrder). */
export const CategoryListResponseSchema = z.object({ categories: z.array(CategorySchema) });
export type CategoryListResponse = z.infer<typeof CategoryListResponseSchema>;

/** POST /api/categories -> 201 Category. Omitted sortOrder appends. Duplicate name -> 409 CONFLICT. */
export const CreateCategoryRequestSchema = z.object({
  name: nameSchema,
  color: HexColorSchema,
  kind: CategoryKindSchema,
  sortOrder: sortOrderSchema.optional(),
});
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequestSchema>;

/** PATCH /api/categories/:id -> Category. */
export const UpdateCategoryRequestSchema = z
  .object({ name: nameSchema, color: HexColorSchema, kind: CategoryKindSchema, sortOrder: sortOrderSchema })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "En az bir alan gerekli.");
export type UpdateCategoryRequest = z.infer<typeof UpdateCategoryRequestSchema>;
/** DELETE /api/categories/:id -> 204; 409 CATEGORY_NOT_EMPTY if it still has types (archived included). */

export const ExpenseTypeSchema = z.object({
  id: IdSchema,
  categoryId: IdSchema,
  name: z.string(),
  icon: z.string(),
  sortOrder: z.number().int(),
  /** UTC ms, or null when active. */
  archivedAt: z.number().int().nullable(),
});
export type ExpenseType = z.infer<typeof ExpenseTypeSchema>;

/** GET /api/types?includeArchived=true. Default returns active types only, ordered by sortOrder. */
export const ListTypesQuerySchema = z.object({
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export type ListTypesQuery = z.infer<typeof ListTypesQuerySchema>;
export const TypeListResponseSchema = z.object({ types: z.array(ExpenseTypeSchema) });
export type TypeListResponse = z.infer<typeof TypeListResponseSchema>;

/** POST /api/types -> 201 ExpenseType. Unknown category -> 404. Duplicate name -> 409 CONFLICT. */
export const CreateTypeRequestSchema = z.object({
  categoryId: IdSchema,
  name: nameSchema,
  icon: iconSchema,
  sortOrder: sortOrderSchema.optional(),
});
export type CreateTypeRequest = z.infer<typeof CreateTypeRequestSchema>;

/** PATCH /api/types/:id -> ExpenseType. Changing categoryId regroups history. `archived` toggles archivedAt. */
export const UpdateTypeRequestSchema = z
  .object({
    categoryId: IdSchema,
    name: nameSchema,
    icon: iconSchema,
    sortOrder: sortOrderSchema,
    archived: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "En az bir alan gerekli.");
export type UpdateTypeRequest = z.infer<typeof UpdateTypeRequestSchema>;

/** DELETE /api/types/:id -> 200: hard-deleted when unused, archived when referenced by expenses. */
export const DeleteTypeResponseSchema = z.object({ result: z.enum(["deleted", "archived"]) });
export type DeleteTypeResponse = z.infer<typeof DeleteTypeResponseSchema>;
