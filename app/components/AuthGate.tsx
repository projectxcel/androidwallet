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

async function promptBiometric(): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: "Authenticate to unlock wallet",
      fallbackLabel: "Use PIN",
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return false;
  }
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

  // ---- refs to prevent double-unlock caused by AppState "inactive" + duplicates ----
  const authInFlightRef = useRef(false);
  const inactiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedRef = useRef(locked);

  // NEW: Track last AppState to ignore duplicate "active" events (Android bug)
  const lastAppState = useRef<AppStateStatus>(AppState.currentState);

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

  async function tryBiometricOnActive() {
    if (authInFlightRef.current) return;
    if (!lockedRef.current) return;
    if (!biometricAvail) return;

    authInFlightRef.current = true;
    const ok = await promptBiometric();
    authInFlightRef.current = false;

    if (ok) {
      setLocked(false);
    }
  }

  async function handleSetupPin() {
    if (!canSubmitSetup) return;
    const hash = await hashPin(pin);
    await SecureStore.setItemAsync(PIN_HASH_KEY, hash);
    setPinMode("verify");
    setLocked(false);
  }

  async function handleVerifyPin() {
    if (!canSubmitVerify) return;
    const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
    const inputHash = await hashPin(pin);
    if (stored === inputHash) {
      setLocked(false);
      setPin("");
    } else {
      Alert.alert("Wrong PIN", "Try again.");
      setPin("");
    }
  }

  async function resetPin() {
    Alert.alert(
      "Reset PIN?",
      "This will delete your PIN and require setting a new one. Your wallet remains safe.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: async () => {
            await SecureStore.deleteItemAsync(PIN_HASH_KEY);
            await SecureStore.deleteItemAsync(PIN_SALT_KEY);
            setPinMode("setup");
            setPin("");
            setPin2("");
          },
        },
      ]
    );
  }

  function handleAppStateChange(next: AppStateStatus) {
    // Ignore duplicate events (common on Android when relaunching after kill)
    if (next === lastAppState.current) return;
    lastAppState.current = next;

    if (next === "background") {
      clearInactiveTimer();
      hardLockNow();
      return;
    }

    if (next === "inactive") {
      clearInactiveTimer();
      inactiveTimerRef.current = setTimeout(() => {
        if (!lockedRef.current) hardLockNow();
      }, 500);
      return;
    }

    // "active"
    clearInactiveTimer();
    if (lockedRef.current) {
      tryBiometricOnActive();
    }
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

        // Initial biometric attempt only if PIN exists and biometrics available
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

    sub = AppState.addEventListener("change", handleAppStateChange);

    return () => {
      sub?.remove();
      clearInactiveTimer();
    };
  }, []);

  // Check wallet existence after unlock (only once)
  useEffect(() => {
    if (!locked && !checkedWalletRef.current && !isOnWalletSetup) {
      checkedWalletRef.current = true;
      (async () => {
        const mnemonic = await SecureStore.getItemAsync(MNEMONIC_KEY);
        if (!mnemonic) {
          router.replace("/wallet-setup");
        } else {
          setWalletReady(true);
        }
      })();
    }
  }, [locked, router, isOnWalletSetup]);

  if (booting) {
    return (
      <View style={styles.boot}>
        <Text style={styles.bootText}>Loading…</Text>
      </View>
    );
  }

  if (locked) {
    return (
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          <ScrollView contentContainerStyle={styles.rootContent}>
            <Text style={styles.title}>Welcome Back</Text>
            <Text style={styles.sub}>Unlock your wallet</Text>

            {biometricAvail && pinMode === "verify" && (
              <Pressable style={styles.btnPrimary} onPress={() => tryBiometricOnActive()}>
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

  // Unlocked + wallet ready
  if (walletReady || isOnWalletSetup) {
    return <>{children}</>;
  }

  // Unlocked but no wallet → should redirect (safety)
  return null;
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