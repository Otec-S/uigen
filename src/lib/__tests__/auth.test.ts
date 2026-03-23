import { test, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const mockCookieStore = {
  get: vi.fn(),
  set: vi.fn(),
  delete: vi.fn(),
};

vi.mock("next/headers", () => ({
  cookies: vi.fn(() => Promise.resolve(mockCookieStore)),
}));

const mockSign = vi.fn().mockResolvedValue("mock-token");
const mockSignJWT = vi.fn(() => ({
  setProtectedHeader: vi.fn().mockReturnThis(),
  setExpirationTime: vi.fn().mockReturnThis(),
  setIssuedAt: vi.fn().mockReturnThis(),
  sign: mockSign,
}));

const mockJwtVerify = vi.fn();

vi.mock("jose", () => ({
  SignJWT: mockSignJWT,
  jwtVerify: mockJwtVerify,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockSign.mockResolvedValue("mock-token");
});

// Dynamically import after mocks are set up
async function getAuth() {
  return await import("@/lib/auth");
}

test("createSession signs a JWT and sets a cookie", async () => {
  const { createSession } = await getAuth();

  await createSession("user-123", "user@example.com");

  expect(mockSignJWT).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "user-123", email: "user@example.com" })
  );
  expect(mockCookieStore.set).toHaveBeenCalledWith(
    "auth-token",
    "mock-token",
    expect.objectContaining({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    })
  );
});

test("createSession sets cookie with 7-day expiry", async () => {
  const { createSession } = await getAuth();
  const before = Date.now();

  await createSession("user-123", "user@example.com");

  const after = Date.now();
  const [, , options] = mockCookieStore.set.mock.calls[0];
  const expiresMs = options.expires.getTime();

  expect(expiresMs).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000);
  expect(expiresMs).toBeLessThanOrEqual(after + 7 * 24 * 60 * 60 * 1000);
});

test("getSession returns null when no cookie is present", async () => {
  mockCookieStore.get.mockReturnValue(undefined);

  const { getSession } = await getAuth();
  const session = await getSession();

  expect(session).toBeNull();
});

test("getSession returns parsed payload for a valid token", async () => {
  mockCookieStore.get.mockReturnValue({ value: "valid-token" });
  mockJwtVerify.mockResolvedValue({
    payload: { userId: "user-123", email: "user@example.com", expiresAt: new Date() },
  });

  const { getSession } = await getAuth();
  const session = await getSession();

  expect(session).toMatchObject({ userId: "user-123", email: "user@example.com" });
  expect(mockJwtVerify).toHaveBeenCalledWith("valid-token", expect.anything());
});

test("getSession returns null when JWT verification fails", async () => {
  mockCookieStore.get.mockReturnValue({ value: "invalid-token" });
  mockJwtVerify.mockRejectedValue(new Error("invalid signature"));

  const { getSession } = await getAuth();
  const session = await getSession();

  expect(session).toBeNull();
});

test("deleteSession removes the auth cookie", async () => {
  const { deleteSession } = await getAuth();

  await deleteSession();

  expect(mockCookieStore.delete).toHaveBeenCalledWith("auth-token");
});

test("verifySession returns null when request has no cookie", async () => {
  const { verifySession } = await getAuth();

  const request = { cookies: { get: vi.fn().mockReturnValue(undefined) } } as any;
  const session = await verifySession(request);

  expect(session).toBeNull();
});

test("verifySession returns payload for a valid request token", async () => {
  mockJwtVerify.mockResolvedValue({
    payload: { userId: "user-456", email: "other@example.com", expiresAt: new Date() },
  });

  const { verifySession } = await getAuth();
  const request = { cookies: { get: vi.fn().mockReturnValue({ value: "valid-token" }) } } as any;
  const session = await verifySession(request);

  expect(session).toMatchObject({ userId: "user-456", email: "other@example.com" });
});

test("verifySession returns null when JWT verification fails", async () => {
  mockJwtVerify.mockRejectedValue(new Error("expired"));

  const { verifySession } = await getAuth();
  const request = { cookies: { get: vi.fn().mockReturnValue({ value: "bad-token" }) } } as any;
  const session = await verifySession(request);

  expect(session).toBeNull();
});
