// Official XCL links (faucet, pool, tip bot, transparency) and an address checker.
// The checker asks pay.projectxcl.com whether an address belongs to an official XCL
// wallet (tip bot, faucet, pool, bridge, invoices), which helps people spot scams.
import React, { useState } from "react";
import { View, Text, Pressable, TextInput, StyleSheet, Linking, Alert } from "react-native";
import axios from "axios";

const LINKS: { label: string; note: string; url: string }[] = [
  { label: "Get free XCL", note: "Faucet: 2 XCL per day", url: "https://faucet.projectxcl.com/" },
  { label: "Mine XCL", note: "Public pool, 0% fee", url: "https://pool.projectxcl.com/" },
  { label: "Tip on Telegram", note: "Official bot: @XCLTIPBOT", url: "https://t.me/XCLTIPBOT" },
  { label: "Transparency & bounties", note: "Supply, reserves, community wallet", url: "https://community.projectxcl.com/" },
  { label: "Start here", note: "Guides for new users", url: "https://projectxcl.com/?page_id=138" },
  { label: "Join the community", note: "Telegram: t.me/projectxcl", url: "https://t.me/projectxcl" },
];

type Result = { kind: "ok" | "warn" | "err"; text: string } | null;

async function open(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert("Can't open link", url);
  }
}

export default function XclHelpCard() {
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

  async function check() {
    const a = addr.trim();
    if (!a) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await axios.get(`https://pay.projectxcl.com/api/verify/${encodeURIComponent(a)}`, { timeout: 15000 });
      const d = r.data || {};
      if (!d.valid) setResult({ kind: "err", text: "That is not a valid XCL address." });
      else if (d.official) setResult({ kind: "ok", text: `Official: ${d.owner}.` });
      else
        setResult({
          kind: "warn",
          text: "Not an official XCL wallet. That's normal for a person's own address, but if someone said it belongs to the tip bot, faucet, pool or bridge, it's a scam.",
        });
    } catch {
      setResult({ kind: "err", text: "Couldn't check right now. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View style={s.card}>
        <Text style={s.label}>Get more XCL</Text>
        {LINKS.map((l) => (
          <Pressable key={l.url} style={s.linkRow} onPress={() => open(l.url)}>
            <View style={{ flex: 1 }}>
              <Text style={s.linkText}>{l.label}</Text>
              <Text style={s.note}>{l.note}</Text>
            </View>
            <Text style={s.arrow}>›</Text>
          </Pressable>
        ))}
      </View>

      <View style={s.card}>
        <Text style={s.label}>Check an address</Text>
        <Text style={s.note}>
          XCL will never message you first or ask for your recovery phrase. Before sending to an address someone gave
          you as "official", check it here.
        </Text>
        <TextInput
          style={s.input}
          value={addr}
          onChangeText={(t) => {
            setAddr(t);
            setResult(null);
          }}
          placeholder="xcl1…"
          placeholderTextColor="#6f6f88"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable style={s.btn} onPress={check} disabled={busy || !addr.trim()}>
          <Text style={s.btnText}>{busy ? "Checking…" : "Check"}</Text>
        </Pressable>
        {result && <Text style={[s.result, result.kind === "ok" ? s.ok : result.kind === "warn" ? s.warn : s.err]}>{result.text}</Text>}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  card: { marginTop: 14, backgroundColor: "#151525", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: "#24243a" },
  label: { color: "#c9c9d6", marginBottom: 8, fontWeight: "700" },
  linkRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#24243a" },
  linkText: { color: "white", fontWeight: "700" },
  note: { color: "#8c8ca3", marginTop: 2 },
  arrow: { color: "#8c8ca3", fontSize: 22, paddingLeft: 8 },
  input: { marginTop: 10, backgroundColor: "#0f0f1a", color: "white", padding: 12, borderRadius: 10, borderWidth: 1, borderColor: "#2a2a44" },
  btn: { marginTop: 10, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#6b4eff", borderRadius: 10, alignSelf: "flex-start" },
  btnText: { color: "white", fontWeight: "700" },
  result: { marginTop: 10, fontWeight: "600" },
  ok: { color: "#4fd39a" },
  warn: { color: "#ffcc66" },
  err: { color: "#ff8a8a" },
});
