import type { DecodedIdTokenCompat } from "@/lib/firebase/auth-server";

import { adminDb } from "@/lib/firebase/admin";
import { verifyFirebaseAuth } from "@/lib/firebase/auth-server";

export type PlatformRole = "user" | "developer" | "admin";

export interface PlatformAccess {
  authenticated: boolean;
  role: PlatformRole;
  canDeveloper: boolean;
  canAdmin: boolean;
  userId: string;
}

function claimIsTrue(token: DecodedIdTokenCompat, name: string): boolean {
  return (token as unknown as Record<string, unknown>)[name] === true;
}

export async function getPlatformRole(
  userId: string,
  token?: DecodedIdTokenCompat,
): Promise<PlatformRole> {
  if (token && (claimIsTrue(token, "admin") || claimIsTrue(token, "developer"))) {
    return claimIsTrue(token, "admin") ? "admin" : "developer";
  }

  const snap = await adminDb.collection("users").doc(userId).get();
  if (snap.exists) {
    const role = snap.get("role");
    if (role === "admin") return "admin";
    if (role === "developer") return "developer";
  }

  return "user";
}

export async function assertDeveloperRole(userId: string): Promise<void> {
  const role = await getPlatformRole(userId);
  if (role !== "developer" && role !== "admin") {
    throw new Error("Developer access required.");
  }
}

export async function assertAdminRole(userId: string): Promise<void> {
  const role = await getPlatformRole(userId);
  if (role !== "admin") {
    throw new Error("Administrator access required.");
  }
}

export async function getPlatformAccess(
  request: Request | { headers: { get(name: string): string | null } },
): Promise<PlatformAccess> {
  const token = await verifyFirebaseAuth(request);
  const role = await getPlatformRole(token.uid, token);
  return {
    authenticated: true,
    role,
    canDeveloper: role === "developer" || role === "admin",
    canAdmin: role === "admin",
    userId: token.uid,
  };
}

export async function requireDeveloperAccess(
  request: Request | { headers: { get(name: string): string | null } },
): Promise<DecodedIdTokenCompat> {
  const token = await verifyFirebaseAuth(request);
  await assertDeveloperRole(token.uid);
  return token;
}

export async function requireAdminAccess(
  request: Request | { headers: { get(name: string): string | null } },
): Promise<DecodedIdTokenCompat> {
  const token = await verifyFirebaseAuth(request);
  await assertAdminRole(token.uid);
  return token;
}
