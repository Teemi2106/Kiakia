import { beforeEach, describe, expect, it, vi } from "vitest";

const requireActiveAccount = vi.fn(() => Promise.resolve());
const verifySession = vi.fn(() => Promise.resolve({ userId: "user-1", email: null, phone: null }));
const uploadAvatarImage = vi.fn();
const createAdminClient = vi.fn();

vi.mock("@/lib/auth/dal", () => ({ requireActiveAccount: () => requireActiveAccount(), verifySession: () => verifySession() }));
vi.mock("@/lib/storage/profile-media", () => ({ uploadAvatarImage: (...args: unknown[]) => uploadAvatarImage(...args) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createAdminClient() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { updateAvatarAction } = await import("./profile");

describe("updateAvatarAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireActiveAccount.mockResolvedValue();
  });

  it("checks account status before handling an upload", async () => {
    requireActiveAccount.mockRejectedValueOnce(new Error("SUSPENDED"));

    await expect(updateAvatarAction(new FormData())).rejects.toThrow("SUSPENDED");
    expect(uploadAvatarImage).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
