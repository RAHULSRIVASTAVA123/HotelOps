import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

function scrypt(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

/**
 * Password hashing with scrypt from the Node standard library: no native build
 * step, and the cost parameters are stored with each hash so they can be raised
 * later without invalidating existing passwords.
 */
const COST = { N: 16_384, r: 8, p: 1, keyLength: 64 } as const;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize("NFKC"), salt, COST.keyLength, {
    N: COST.N,
    r: COST.r,
    p: COST.p,
    maxmem: 128 * COST.N * COST.r * 2,
  });

  return [
    "scrypt",
    COST.N,
    COST.r,
    COST.p,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;

  const salt = Buffer.from(saltRaw, "base64url");
  const expected = Buffer.from(hashRaw, "base64url");

  let derived: Buffer;
  try {
    derived = await scrypt(password.normalize("NFKC"), salt, expected.length, {
      N,
      r,
      p,
      maxmem: 128 * N * r * 2,
    });
  } catch {
    return false;
  }

  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export interface PasswordPolicyResult {
  ok: boolean;
  message?: string;
}

/**
 * Length first, then an obvious-password check. Deliberately not a maze of
 * character-class rules, which push people towards "Passw0rd!".
 */
export function checkPasswordPolicy(password: string): PasswordPolicyResult {
  if (password.length < 10) {
    return { ok: false, message: "Use at least 10 characters." };
  }
  if (password.length > 200) {
    return { ok: false, message: "That password is too long." };
  }
  if (/^(.)\1+$/.test(password)) {
    return { ok: false, message: "Use something less repetitive." };
  }
  const common = ["password", "12345678", "qwerty", "hostel", "welcome", "admin123"];
  const lowered = password.toLowerCase();
  if (common.some((entry) => lowered.includes(entry))) {
    return { ok: false, message: "That password is too easy to guess." };
  }
  return { ok: true };
}
