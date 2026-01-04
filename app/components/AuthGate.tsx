// app/components/AuthGate.tsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  AppState,
  AppStateStatus,
  Alert,
  Platform,
  KeyboardAvoidingView,
  ScrollView,
  Keyboard,
  TouchableWithoutFeedback,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import * as ExpoCrypto from "expo-crypto";
import { useRouter, useSegments } from "expo-router";

type Props = { children: React.ReactNode };

const PIN_HASH_KEY = "app_pin_hash_v1";
const PIN_SALT_KEY = "app_pin_salt_v1";

// Wallet key your app uses as “source of truth”
const MNEMONIC_KEY = "xcl_mnemonic";

async function sha256(s: string) {
  return ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, s);
}

async function getOrCreateSalt() {
  let salt = await SecureStore.getItemAsync(PIN_SALT_KEY);
  if (salt) return salt;

  const bytes = await ExpoCrypto.getRandomBytesAsync(16);
  salt = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  await SecureStore.setItemAsync(PIN_SALT_KEY, salt);
  return salt;
}

async function hashPin(pin: string) {
  const salt = await getOrCreateSalt();
  return sha256(`${salt}:${pin}`);
}

export default function AuthGate({ children }: Props) {
  const router = useRouter();
  const segments = useSegments();

  const [locked, setLocked] = useState(true);
  const [booting, setBooting] = useState(true);

  // after PIN/biometric unlock, we also require wallet setup
  const [walletReady, setWalletReady] = useState(false);

  const [pinMode, setPinMode] = useState<"setup" | "verify">("verify");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");

  const [biometricAvail, setBiometricAvail] = useState(false);

  const confirmRef = useRef<TextInput | null>(null);
  const checkedWalletRef = useRef(false);

  // ---- refs to prevent double-unlock caused by AppState "inactive" ----
  const authInFlightRef = useRef(false);
  const inactiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedRef = useRef(locked);
  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  const canSubmitSetup = useMemo(() => pin.length >= 4 && pin === pin2, [pin, pin2]);
  const canSubmitVerify = useMemo(() => pin.length >= 4, [pin]);

  // Are we currently on the wallet setup route?
  const isOnWalletSetup = segments?.[0] === "wallet-setup";

  function clearInactiveTimer() {
    if (inactiveTimerRef.current) {
      clearTimeout(inactiveTimerRef.current);
      inactiveTimerRef.current = null;
    }
  }

  function hardLockNow() {
    setLocked(true);
    setWalletReady(false);
    checkedWalletRef.current = false;
    setPin("");
    setPin2("");
  }

  useEffect(() => {
    let sub: any;

    (async () => {
      try {
        // Decide if PIN is already set
        const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
        setPinMode(stored ? "verify" : "setup");

        // Biometric availability
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const enrolled = await LocalAuthentication.isEnrolledAsync();
        setBiometricAvail(Boolean(hasHardware && enrolled));

        // Try biometric first if possible (only if locked)
        if (stored && hasHardware && enrolled) {
          const ok = await promptBiometric();
          if (ok) setLocked(false);
        }
      } catch {
        // fall back to PIN UI
      } finally {
        setBooting(false);
      }
    })();

    // AppState handling:
    // - DO NOT lock immediately on "inactive" (biometric prompts often trigger it)
    // - Lock on "background" (real background)
    // - Debounce "inactive" into a lock only if it persists and no auth is in-flight
    sub = AppState.addEventListener("change", async (next: AppStateStatus) => {
      if (next === "background") {
        clearInactiveTimer();
        // If auth UI momentarily backgrounds (rare), don't immediately re-lock mid-auth.
        if (!authInFlightRef.current) {
          hardLockNow();
        }
        return;
      }

      if (next === "inactive") {
        clearInactiveTimer();
        inactiveTimerRef.current = setTimeout(() => {
          // Only lock if we're still not actively authenticating
          if (!authInFlightRef.current) hardLockNow();
        }, 600);
        return;
      }

      if (next === "active") {
        clearInactiveTimer();

        const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
        setPinMode(stored ? "verify" : "setup");

        // Only auto-prompt biometrics if we are currently locked.
        // This prevents a second prompt right after a successful unlock.
        if (stored && lockedRef.current) {
          const hasHardware = await LocalAuthentication.hasHardwareAsync();
          const enrolled = await LocalAuthentication.isEnrolledAsync();
          setBiometricAvail(Boolean(hasHardware && enrolled));

          if (hasHardware && enrolled) {
            const ok = await promptBiometric();
            if (ok) setLocked(false);
          }
        }
      }
    });

    return () => {
      clearInactiveTimer();
      sub?.remove?.();
    };
  }, []);

  // After unlock, enforce wallet setup once
  useEffect(() => {
    if (booting || locked) return;

    if (checkedWalletRef.current) return;
    checkedWalletRef.current = true;

    (async () => {
      try {
        const m = await SecureStore.getItemAsync(MNEMONIC_KEY);
        if (!m) {
          setWalletReady(false);
          router.replace("/wallet-setup");
          return;
        }
        setWalletReady(true);
      } catch {
        setWalletReady(false);
        router.replace("/wallet-setup");
      }
    })();
  }, [booting, locked, router]);

  async function promptBiometric() {
    try {
      authInFlightRef.current = true;
      const r = await LocalAuthentication.authenticateAsync({
        promptMessage: "Unlock wallet",
        fallbackLabel: "Use PIN",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
      });
      return !!r.success;
    } catch {
      return false;
    } finally {
      // Give AppState a beat to settle back to "active" before we allow lock logic again
      setTimeout(() => {
        authInFlightRef.current = false;
      }, 250);
    }
  }

  async function handleSetupPin() {
    try {
      if (!canSubmitSetup) return;

      const h = await hashPin(pin);
      await SecureStore.setItemAsync(PIN_HASH_KEY, h);

      setLocked(false);
      setWalletReady(false);
      checkedWalletRef.current = false;

      setPin("");
      setPin2("");
      Keyboard.dismiss();
      Alert.alert("PIN set ✅", "Your wallet will require biometrics or this PIN to open.");
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Failed to set PIN");
    }
  }

  async function handleVerifyPin() {
    try {
      if (!canSubmitVerify) return;

      const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
      if (!stored) {
        setPinMode("setup");
        return;
      }

      const h = await hashPin(pin);
      if (h !== stored) return Alert.alert("Wrong PIN", "Try again.");

      setLocked(false);
      setWalletReady(false);
      checkedWalletRef.current = false;

      setPin("");
      setPin2("");
      Keyboard.dismiss();
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Failed to verify PIN");
    }
  }

  async function resetPin() {
    Alert.alert("Reset PIN?", "This removes the PIN on this device. You will need to set a new one.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Reset",
        style: "destructive",
        onPress: async () => {
          await SecureStore.deleteItemAsync(PIN_HASH_KEY);
          await SecureStore.deleteItemAsync(PIN_SALT_KEY);
          setPinMode("setup");
          setLocked(true);

          setWalletReady(false);
          checkedWalletRef.current = false;

          setPin("");
          setPin2("");
        },
      },
    ]);
  }

  if (booting) {
    return (
      <View style={styles.boot}>
        <Text style={styles.bootText}>Securing wallet…</Text>
      </View>
    );
  }

  // If unlocked but wallet isn't ready, only block when not already on wallet-setup
  if (!locked && !walletReady && !isOnWalletSetup) {
    return (
      <View style={styles.boot}>
        <Text style={styles.bootText}>Loading wallet…</Text>
      </View>
    );
  }

  // If unlocked and walletReady (or we're on wallet setup), show the app routes
  if (!locked && (walletReady || isOnWalletSetup)) return <>{children}</>;

  const keyboardOffset = Platform.select({ ios: 80, android: 0, default: 0 });

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={keyboardOffset}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <ScrollView
          contentContainerStyle={styles.rootContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.title}>🔒 Unlock</Text>
          <Text style={styles.sub}>
            {pinMode === "setup"
              ? "Set a PIN (required). Biometrics will be used automatically when available."
              : "Use biometrics or enter your PIN."}
          </Text>

          {pinMode === "verify" && biometricAvail && (
            <Pressable style={styles.btnPrimary} onPress={async () => setLocked(!(await promptBiometric()))}>
              <Text style={styles.btnText}>
                {Platform.OS === "ios" ? "Use Face ID / Touch ID" : "Use Fingerprint / Face"}
              </Text>
            </Pressable>
          )}

          <View style={styles.card}>
            <Text style={styles.label}>{pinMode === "setup" ? "Create PIN" : "PIN"}</Text>

            <TextInput
              style={styles.input}
              value={pin}
              onChangeText={setPin}
              keyboardType="number-pad"
              placeholder="••••"
              placeholderTextColor="#7c7c96"
              secureTextEntry
              maxLength={12}
              returnKeyType={pinMode === "setup" ? "next" : "done"}
              onSubmitEditing={() => {
                if (pinMode === "setup") confirmRef.current?.focus();
                else handleVerifyPin();
              }}
              blurOnSubmit={pinMode !== "setup"}
            />

            {pinMode === "setup" && (
              <>
                <Text style={[styles.label, { marginTop: 10 }]}>Confirm PIN</Text>
                <TextInput
                  ref={(r) => (confirmRef.current = r)}
                  style={styles.input}
                  value={pin2}
                  onChangeText={setPin2}
                  keyboardType="number-pad"
                  placeholder="••••"
                  placeholderTextColor="#7c7c96"
                  secureTextEntry
                  maxLength={12}
                  returnKeyType="done"
                  onSubmitEditing={handleSetupPin}
                />
              </>
            )}

            <View style={{ flexDirection: "row", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              {pinMode === "setup" ? (
                <Pressable style={[styles.btnPrimary, !canSubmitSetup && styles.btnDisabled]} onPress={handleSetupPin}>
                  <Text style={styles.btnText}>Set PIN</Text>
                </Pressable>
              ) : (
                <Pressable style={[styles.btnPrimary, !canSubmitVerify && styles.btnDisabled]} onPress={handleVerifyPin}>
                  <Text style={styles.btnText}>Unlock</Text>
                </Pressable>
              )}

              {pinMode === "verify" && (
                <Pressable style={styles.btn} onPress={resetPin}>
                  <Text style={styles.btnText}>Reset PIN</Text>
                </Pressable>
              )}

              <Pressable style={styles.btn} onPress={() => Keyboard.dismiss()}>
                <Text style={styles.btnText}>Hide Keyboard</Text>
              </Pressable>
            </View>
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#0b0b12", padding: 16 },
  bootText: { color: "white", fontWeight: "800", fontSize: 18 },

  root: { flex: 1, backgroundColor: "#0b0b12" },
  rootContent: {
    flexGrow: 1,
    padding: 16,
    justifyContent: "center",
  },

  title: { color: "white", fontSize: 28, fontWeight: "900" },
  sub: { color: "#c9c9d6", marginTop: 8, marginBottom: 14 },

  card: {
    marginTop: 14,
    backgroundColor: "#151525",
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#24243a",
  },
  label: { color: "#c9c9d6", marginBottom: 8, fontWeight: "700" },
  input: {
    backgroundColor: "#0f0f1a",
    color: "white",
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2a2a44",
  },

  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#6b4eff", borderRadius: 10 },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: "white", fontWeight: "800" },
});
