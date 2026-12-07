// app/components/ReauthProvider.tsx
// requireAuth(reason): asks for Face ID / fingerprint, or the app PIN, before a
// sensitive action. Used for the recovery phrase, sending and dapp signing.
import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { Modal, View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { biometricAvailable, promptBiometric, verifyPin, formatWait } from "../lib/security";

type Ctx = { requireAuth: (reason: string) => Promise<boolean> };
const ReauthContext = createContext<Ctx>({ requireAuth: async () => false });

export function useReauth() {
  return useContext(ReauthContext);
}

export default function ReauthProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const busy = useRef(false);

  const finish = useCallback((ok: boolean) => {
    setVisible(false);
    setPin("");
    setError("");
    const r = resolver.current;
    resolver.current = null;
    busy.current = false;
    r?.(ok);
  }, []);

  const requireAuth = useCallback(async (why: string) => {
    if (busy.current) return false;
    busy.current = true;
    if (await biometricAvailable()) {
      if (await promptBiometric(why)) {
        busy.current = false;
        return true;
      }
    }
    // Fall back to the app PIN.
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setReason(why);
      setPin("");
      setError("");
      setVisible(true);
    });
  }, []);

  async function submit() {
    if (pin.length < 4) return;
    const r = await verifyPin(pin);
    if (r.ok) return finish(true);
    setPin("");
    setError(
      r.lockedMs > 0
        ? `Too many wrong PINs. Try again in ${formatWait(r.lockedMs)}.`
        : `Wrong PIN. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? "try" : "tries"} left before a lockout.`
    );
  }

  return (
    <ReauthContext.Provider value={{ requireAuth }}>
      {children}
      <Modal visible={visible} transparent animationType="fade" onRequestClose={() => finish(false)}>
        <View style={s.backdrop}>
          <View style={s.card}>
            <Text style={s.title}>Confirm it’s you</Text>
            <Text style={s.sub}>{reason}</Text>
            <TextInput
              style={s.input}
              value={pin}
              onChangeText={setPin}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={12}
              autoFocus
              placeholder="App PIN"
              placeholderTextColor="#7c7c96"
              onSubmitEditing={submit}
            />
            {!!error && <Text style={s.err}>{error}</Text>}
            <View style={s.row}>
              <Pressable style={s.btn} onPress={() => finish(false)}>
                <Text style={s.btnText}>Cancel</Text>
              </Pressable>
              <Pressable style={[s.btnPrimary, pin.length < 4 && { opacity: 0.5 }]} onPress={submit}>
                <Text style={s.btnText}>Confirm</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ReauthContext.Provider>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", padding: 24 },
  card: { backgroundColor: "#151525", borderRadius: 14, padding: 16, borderWidth: 1, borderColor: "#24243a" },
  title: { color: "white", fontSize: 20, fontWeight: "900" },
  sub: { color: "#c9c9d6", marginTop: 6, marginBottom: 12 },
  input: { backgroundColor: "#0f0f1a", color: "white", padding: 12, borderRadius: 10, borderWidth: 1, borderColor: "#2a2a44" },
  err: { color: "#ff8080", marginTop: 8 },
  row: { flexDirection: "row", gap: 10, marginTop: 14, justifyContent: "flex-end" },
  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#6b4eff", borderRadius: 10 },
  btnText: { color: "white", fontWeight: "800" },
});
