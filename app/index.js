import React, { useEffect, useMemo, useState } from "react";
import { SafeAreaView, View, Text, TextInput, Pressable, Alert, StyleSheet } from "react-native";
import axios from "axios";
import QRCode from "react-native-qrcode-svg";
import * as Clipboard from "expo-clipboard";
import * as SecureStore from "expo-secure-store";

const API_BASE = "https://bridgecall.projectxcl.com"; // <-- your nginx domain
const API_KEY = ""; // optional for now; if you enforce key on endpoints, paste it here

function maskAddr(a) {
  if (!a) return "";
  if (a.length < 16) return a;
  return `${a.slice(0, 8)}…${a.slice(-6)}`;
}

async function apiGet(path) {
  const headers = {};
  if (API_KEY) headers["x-api-key"] = API_KEY;
  const res = await axios.get(`${API_BASE}${path}`, { headers, timeout: 15000 });
  return res.data;
}

export default function App() {
  const [address, setAddress] = useState("");
  const [balance, setBalance] = useState(null);
  const [utxoCount, setUtxoCount] = useState(null);
  const [loading, setLoading] = useState(false);

  // load saved address on boot
  useEffect(() => {
    (async () => {
      const saved = await SecureStore.getItemAsync("xcl_address");
      if (saved) setAddress(saved);
    })();
  }, []);

  const validAddr = useMemo(() => /^xcl1[0-9a-z]{20,}$/i.test(address.trim()), [address]);

  async function saveAddress() {
    const a = address.trim();
    if (!/^xcl1[0-9a-z]{20,}$/i.test(a)) {
      Alert.alert("Invalid XCL address", "Address must start with xcl1…");
      return;
    }
    await SecureStore.setItemAsync("xcl_address", a);
    Alert.alert("Saved", "Address stored on device.");
  }

  async function copyAddress() {
    const a = address.trim();
    if (!a) return;
    await Clipboard.setStringAsync(a);
    Alert.alert("Copied", "Address copied to clipboard.");
  }

  async function refresh() {
    const a = address.trim();
    if (!a) return;
    setLoading(true);
    try {
      // optional: tell node to watch it (watch-only)
      // await apiGet(`/v1/watch?address=${encodeURIComponent(a)}`); // only if you expose it as GET; your current API uses POST

      const r = await apiGet(`/v1/balance/${encodeURIComponent(a)}`);
      setBalance(r.balance);
      setUtxoCount(r.utxoCount);
    } catch (e) {
      Alert.alert("Error", e?.response?.data?.error || e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <Text style={styles.title}>XCL Wallet (A1)</Text>
      <Text style={styles.sub}>Watch-only: receive + balance</Text>

      <View style={styles.card}>
        <Text style={styles.label}>Your XCL Address</Text>
        <TextInput
          style={styles.input}
          value={address}
          onChangeText={setAddress}
          placeholder="xcl1..."
          autoCapitalize="none"
          autoCorrect={false}
        />

        <View style={styles.row}>
          <Pressable style={styles.btn} onPress={saveAddress}>
            <Text style={styles.btnText}>Save</Text>
          </Pressable>
          <Pressable style={styles.btn} onPress={copyAddress} disabled={!address.trim()}>
            <Text style={styles.btnText}>Copy</Text>
          </Pressable>
          <Pressable style={styles.btnPrimary} onPress={refresh} disabled={!validAddr || loading}>
            <Text style={styles.btnText}>{loading ? "…" : "Refresh"}</Text>
          </Pressable>
        </View>

        {validAddr ? (
          <View style={{ alignItems: "center", marginTop: 16 }}>
            <QRCode value={address.trim()} size={180} />
            <Text style={styles.mono}>{maskAddr(address.trim())}</Text>
          </View>
        ) : (
          <Text style={styles.warn}>Enter a valid xcl1… address to show QR + balance.</Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Balance</Text>
        <Text style={styles.big}>{balance === null ? "—" : `${balance} XCL`}</Text>
        <Text style={styles.sub2}>UTXOs: {utxoCount === null ? "—" : utxoCount}</Text>
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerText}>Next: generate keys + send (A2)</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 16, backgroundColor: "#0b0b12" },
  title: { fontSize: 26, fontWeight: "800", color: "white" },
  sub: { marginTop: 4, color: "#c9c9d6" },
  card: { marginTop: 14, backgroundColor: "#151525", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: "#24243a" },
  label: { color: "#c9c9d6", marginBottom: 8 },
  input: { backgroundColor: "#0f0f1a", color: "white", padding: 12, borderRadius: 10, borderWidth: 1, borderColor: "#2a2a44" },
  row: { flexDirection: "row", gap: 10, marginTop: 10 },
  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#6b4eff", borderRadius: 10 },
  btnText: { color: "white", fontWeight: "700" },
  warn: { marginTop: 12, color: "#ffcc66" },
  big: { marginTop: 8, fontSize: 28, fontWeight: "800", color: "white" },
  sub2: { marginTop: 4, color: "#c9c9d6" },
  mono: { marginTop: 10, color: "#c9c9d6" },
  footer: { marginTop: "auto", paddingVertical: 10 },
  footerText: { color: "#8c8ca3" },
});
