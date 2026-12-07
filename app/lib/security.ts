// app/lib/security.ts
// PIN storage, wrong-PIN lockout and identity re-checks shared by the lock screen
// and by sensitive actions (showing the recovery phrase, sending, signing).
import * as SecureStore from "expo-secure-store";
import * as ExpoCrypto from "expo-crypto";
import * as LocalAuthentication from "expo-local-authentication";

export const PIN_HASH_KEY = "app_pin_hash_v1";
export const PIN_SALT_KEY = "app_pin_salt_v1";
const PIN_FAIL_KEY = "app_pin_fail_v1"; // {"count":n,"until":ms}
export const MNEMONIC_KEY = "xcl_mnemonic";

// After FREE_ATTEMPTS wrong PINs, each further miss locks the app for longer:
// 30s, 1m, 2m, 4m ... up to 1 hour. Survives app restarts.
const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 60 * 60_000;

async function sha256(s: string) {
  return ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, s);
}

async function getOrCreateSalt() {
  let salt = await SecureStore.getItemAsync(PIN_SALT_KEY);
  if (salt) return salt;
  const bytes = await ExpoCrypto.getRandomBytesAsync(16);
  salt = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  await SecureStore.setItemAsync(PIN_SALT_KEY, salt);
  return salt;
}

export async function hashPin(pin: string) {
  const salt = await getOrCreateSalt();
  return sha256(`${salt}:${pin}`);
}

export async function hasPin() {
  return Boolean(await SecureStore.getItemAsync(PIN_HASH_KEY));
}

export async function setPin(pin: string) {
  await SecureStore.setItemAsync(PIN_HASH_KEY, await hashPin(pin));
  await SecureStore.deleteItemAsync(PIN_FAIL_KEY);
}

type FailState = { count: number; until: number };

async function readFails(): Promise<FailState> {
  try {
    const raw = await SecureStore.getItemAsync(PIN_FAIL_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return { count: Number(v?.count) || 0, until: Number(v?.until) || 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}

/** Milliseconds until another PIN attempt is allowed (0 = allowed now). */
export async function pinLockRemainingMs() {
  const f = await readFails();
  return Math.max(0, f.until - Date.now());
}

export type PinResult = { ok: true } | { ok: false; lockedMs: number; attemptsLeft: number };

/** Checks a PIN, counting failures and applying the lockout. */
export async function verifyPin(pin: string): Promise<PinResult> {
  const f = await readFails();
  const now = Date.now();
  if (f.until > now) return { ok: false, lockedMs: f.until - now, attemptsLeft: 0 };

  const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
  if (stored && stored === (await hashPin(pin))) {
    await SecureStore.deleteItemAsync(PIN_FAIL_KEY);
    return { ok: true };
  }

  const count = f.count + 1;
  let until = 0;
  if (count >= FREE_ATTEMPTS) {
    until = now + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (count - FREE_ATTEMPTS));
  }
  await SecureStore.setItemAsync(PIN_FAIL_KEY, JSON.stringify({ count, until }));
  return { ok: false, lockedMs: Math.max(0, until - now), attemptsLeft: Math.max(0, FREE_ATTEMPTS - count) };
}

export function normalizeMnemonic(input: string) {
  return (input || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** True if the phrase matches the wallet stored on this phone. */
export async function phraseMatchesWallet(phrase: string) {
  const stored = await SecureStore.getItemAsync(MNEMONIC_KEY);
  if (!stored) return false;
  return normalizeMnemonic(stored) === normalizeMnemonic(phrase);
}

export async function biometricAvailable() {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

export async function promptBiometric(message: string) {
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: message,
      fallbackLabel: "Use PIN",
      cancelLabel: "Cancel",
      disableDeviceFallback: true, // the app PIN is the fallback, not the phone's passcode
    });
    return r.success;
  } catch {
    return false;
  }
}

export function formatWait(ms: number) {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} seconds`;
  const m = Math.ceil(s / 60);
  return m === 1 ? "1 minute" : `${m} minutes`;
}
