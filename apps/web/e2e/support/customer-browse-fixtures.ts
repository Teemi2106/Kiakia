/**
 * Read-only customer browsing fixtures from the isolated local Supabase seed.
 * These credentials/data exist only in `supabase/seed.sql`; the browse cache
 * spec also requires `assertLocalStack()` before opening the application.
 */
export const localCustomerBrowseFixture = {
  customer: {
    email: "dev@kiakia.local",
    password: "dev-seed-only",
  },
  vendor: {
    id: "20000000-0000-0000-0000-000000000001",
    slug: "the-place",
    name: "The Place",
    firstMenuItem: "Jollof Rice",
  },
} as const;
