import { hash, verify } from "@node-rs/argon2";

// argon2id (algorithm 2), 19 MiB, t=2, p=1 (OWASP minimum profile).
const OPTIONS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false; // malformed hash
  }
}

let dummyHash: Promise<string> | undefined;

/** Verifies against a throwaway hash so unknown usernames cost the same as wrong passwords. Always false. */
export async function dummyVerify(password: string): Promise<false> {
  dummyHash ??= hashPassword("nomi-dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
  return false;
}
