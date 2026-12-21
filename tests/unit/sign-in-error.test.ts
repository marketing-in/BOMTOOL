import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_UNAVAILABLE, signInMessage } from "@/lib/sign-in-error";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { user: { findUnique }, auditLog: { create: vi.fn() } } }));

type Authorize = (raw: Record<string, string>) => Promise<unknown>;
const authorize = async () => ((await import("@/lib/auth")).authOptions.providers[0] as unknown as { options: { authorize: Authorize } }).options.authorize;

describe("a sign-in that fails", () => {
  beforeEach(() => {
    findUnique.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  it("blames the password only when the sign-in was refused", () => {
    expect(signInMessage({ error: "CredentialsSignin", status: 401 })).toBe("Email or password is incorrect.");
    for (const res of [{ error: SIGN_IN_UNAVAILABLE }, { error: "Configuration" }, undefined]) expect(signInMessage(res)).toContain("not the problem");
  });
  it("does not send the database's own error, or its address, to the browser", async () => {
    findUnique.mockRejectedValue(new Error("Can't reach database server at `db.example.test:5432`"));
    await expect((await authorize())({ email: "someone", password: "x" })).rejects.toThrow(new Error(SIGN_IN_UNAVAILABLE));
  });
  it("still refuses an unknown user quietly", async () => {
    findUnique.mockResolvedValue(null);
    expect(await (await authorize())({ email: "someone", password: "x" })).toBeNull();
  });
});
