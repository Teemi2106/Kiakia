import { MEAL_CATEGORIES } from "@kiakia/domain";
import { z } from "zod";

const categoryKeys = new Set(MEAL_CATEGORIES.map((category) => category.key));

export const HomeBrowseFilterSchema = z.object({
  state: z.string().trim().min(1).max(80).optional(),
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().refine((value) => categoryKeys.has(value), "Unknown meal category").optional(),
  open: z.enum(["1"]).optional(),
  quick: z.enum(["1"]).optional(),
  sort: z.enum(["rating", "name"]).optional(),
}).strict().transform((value) => ({
  state: value.state || null,
  q: value.q || undefined,
  category: value.category,
  open: value.open === "1",
  quick: value.quick === "1",
  sort: value.sort ?? "name",
}));

export type HomeBrowseFilterInput = z.infer<typeof HomeBrowseFilterSchema>;

export interface HomeBrowseFilterParams {
  state: string | null;
  q?: string;
  category?: string;
  open?: boolean;
  quick?: boolean;
  sort?: "rating" | "name";
}

/** Validates and normalizes query parameters before they reach PostgREST. */
export function parseHomeBrowseFilterParams(params: URLSearchParams) {
  const raw: Record<string, string> = {};
  const allowed = new Set(["state", "q", "category", "open", "quick", "sort"]);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) {
      return { success: false as const, error: new Error(`Unsupported or repeated query parameter: ${key}`) };
    }
    const value = params.get(key);
    if (value !== null) raw[key] = value;
  }
  return HomeBrowseFilterSchema.safeParse(raw);
}

/** Canonical URL representation shared by client query keys and the API. */
export function serializeHomeBrowseFilterParams(input: HomeBrowseFilterParams): string {
  const params = new URLSearchParams();
  if (input.state?.trim()) params.set("state", input.state.trim());
  if (input.q?.trim()) params.set("q", input.q.trim());
  if (input.category) params.set("category", input.category);
  if (input.open) params.set("open", "1");
  if (input.quick) params.set("quick", "1");
  if (input.sort === "rating") params.set("sort", "rating");
  else if (input.sort === "name") params.set("sort", "name");
  return params.toString();
}

export function publicHomeFilterCacheKey(input: HomeBrowseFilterParams): string {
  const stateKey = input.state?.trim().toLowerCase() || "all";
  const canonical = { ...input, state: input.state?.trim() || null, sort: input.sort ?? "name" };
  return `public-browse:v1:home-filter:${encodeURIComponent(stateKey)}:${serializeHomeBrowseFilterParams(canonical)}`;
}

export function publicHomeFilterTag(state: string | null): string {
  return `home-filter:${state?.trim().toLowerCase() || "all"}`;
}
