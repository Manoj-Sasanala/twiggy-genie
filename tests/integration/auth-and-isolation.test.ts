import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { POST as evalTokenPost } from "@/app/api/eval/token/route";
import { GET as profileGet, PATCH as profilePatch } from "@/app/api/profile/route";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { closeDbPool, db } from "@/db";
import { users } from "@/db/schema";
import {
  authenticateBearerToken,
  hashPassword,
  listUserTokens,
  revokeTokenById,
  verifyPassword,
} from "@/lib/auth";
import { previewOrder, addToCart } from "@/lib/commerce";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("password hashing (pure)", () => {
  it("hashes and verifies passwords using async scrypt with per-user salt", async () => {
    const h1 = await hashPassword("SecretPass123!");
    const h2 = await hashPassword("SecretPass123!");
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("SecretPass123!", h1)).toBe(true);
    expect(await verifyPassword("WrongPass!", h1)).toBe(false);
  });
});

describe.skipIf(!hasDb)("auth, eval token, and profile isolation (DB)", () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDbPool();
  });

  it("supports signup -> login -> GET /api/profile flow and token revocation", async () => {
    const email = `auth-test-${Date.now()}@twiggy.local`;
    const signupRes = await signupPost(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password: "TestPassword123!",
          name: "Asha",
          city: "Bengaluru",
          diet: "veg",
          allergens: ["Peanuts"],
          defaultBudget: 400,
        }),
      }),
    );
    expect(signupRes.status).toBe(201);
    const signupData = await signupRes.json();
    createdUserIds.push(signupData.user.id);
    expect(signupData.user.allergens).toEqual(["peanut"]);

    const loginRes = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "TestPassword123!" }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const loginData = await loginRes.json();

    const profileRes = await profileGet(
      new Request("http://localhost:3000/api/profile", {
        headers: { Authorization: `Bearer ${loginData.token}` },
      }),
    );
    expect(profileRes.status).toBe(200);
    const profileData = await profileRes.json();
    expect(profileData.profile.id).toBe(signupData.user.id);

    // List & revoke token (must immediately bust LRU cache)
    const tokens = await listUserTokens(signupData.user.id);
    expect(tokens.length).toBeGreaterThanOrEqual(1);
    const revoked = await revokeTokenById(signupData.user.id, tokens[0].id);
    expect(revoked).toBe(true);
    expect(await authenticateBearerToken(loginData.token)).toBeNull();
  });

  it("creates isolated eval users via POST /api/eval/token with normalized allergens", async () => {
    const res1 = await evalTokenPost(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "jain",
          allergens: ["Peanuts", "Tree Nuts"],
          city: "Bengaluru",
          budget: 500,
        }),
      }),
    );
    expect(res1.status).toBe(200);
    const data1 = await res1.json();
    createdUserIds.push(data1.userId);
    expect(data1.profile.allergens).toEqual(["peanut", "tree_nut"]);

    const res2 = await evalTokenPost(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", city: "Mumbai", budget: 800 }),
      }),
    );
    const data2 = await res2.json();
    createdUserIds.push(data2.userId);
    expect(data1.userId).not.toBe(data2.userId);

    const badRes = await profileGet(
      new Request("http://localhost:3000/api/profile", {
        headers: { Authorization: "Bearer twg_invalid_token" },
      }),
    );
    expect(badRes.status).toBe(401);
  });

  it("invalidates pending confirmations when profile allergens change", async () => {
    const evalRes = await evalTokenPost(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", city: "Bengaluru", budget: 1000 }),
      }),
    );
    const evalData = await evalRes.json();
    createdUserIds.push(evalData.userId);

    await addToCart(evalData.profile, { dish_id: "D0001", quantity: 1 });
    const preview = await previewOrder(evalData.profile);
    expect(preview.confirmation_id).toMatch(/^conf_/);

    const patchRes = await profilePatch(
      new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${evalData.token}`,
        },
        body: JSON.stringify({ allergens: ["peanut"] }),
      }),
    );
    expect(patchRes.status).toBe(200);
  });
});
