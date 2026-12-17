// app/wallet-setup.tsx
import React, { useMemo, useState } from "react";
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Keyboard,
  TouchableWithoutFeedback,
  Alert,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import * as ExpoCrypto from "expo-crypto";

import { mnemonicToSeedSync, validateMnemonic, entropyToMnemonic } from "@scure/bip39";
import { wordlist as WORDLIST_EN } from "@scure/bip39/wordlists/english.js";
import { HDKey } from "@scure/bip32";

import * as secp from "@noble/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { hmac } from "@noble/hashes/hmac";
import { concatBytes } from "@noble/hashes/utils";
import { bech32 } from "bech32";

import { useRouter } from "expo-router";
import RecoveryPhraseModal from "./components/RecoveryPhraseModal";
import { ethers } from "ethers";

// ---- noble adapters (avoid crypto.subtle) ----
const _secp: any = secp;
if (_secp.utils) {
  _secp.utils.sha256Sync = (...msgs: Uint8Array[]) => sha256(concatBytes(...msgs));
  _secp.utils.hmacSha256Sync = (key: Uint8Array, ...msgs: Uint8Array[]) =>
    hmac(sha256, key, concatBytes(...msgs));
  _secp.utils.sha256 = async (...msgs: Uint8Array[]) => sha256(concatBytes(...msgs));
  _secp.utils.hmacSha256 = async (key: Uint8Array, ...msgs: Uint8Array[]) =>
    hmac(sha256, key, concatBytes(...msgs));
}
if (_secp.hashes) {
  _secp.hashes.sha256 = (msg: Uint8Array) => sha256(msg);
  _secp.hashes.hmacSha256 = (key: Uint8Array, msg: Uint8Array) => hmac(sha256, key, msg);
}
if (_secp.etc) {
  _secp.etc.sha256Sync = (...msgs: Uint8Array[]) => sha256(concatBytes(...msgs));
  _secp.etc.hmacSha256Sync = (key: Uint8Array, ...msgs: Uint8Array[]) =>
    hmac(sha256, key, concatBytes(...msgs));
}

// ---- constants matching your app ----
const XCL_HRP = "xcl";
// SLIP-0044 coin type for XCL. Wallets created before this change used
// Litecoin's coin type 2; imports check that path first so old phrases still restore.
const XCL_COIN_TYPE = 9332;
const XCL_PATH = `m/84'/${XCL_COIN_TYPE}'/0'/0/0`;
const XCL_LEGACY_PATH = "m/84'/2'/0'/0/0";
const XCL_ADDR_API = "https://explorer.projectxcl.com/ext/getaddress";

// true = address has on-chain history, false = unused, null = lookup failed
async function addressHasHistory(addr: string): Promise<boolean | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(`${XCL_ADDR_API}/${encodeURIComponent(addr)}`, { signal: ctrl.signal });
    if (!r.ok) return null;
    const d: any = await r.json();
    if (d?.error) return String(d.error).toLowerCase().includes("not found") ? false : null;
    return Number(d?.received || 0) > 0 || (Array.isArray(d?.last_txs) && d.last_txs.length > 0);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
const EVM_PATH = "m/44'/60'/0'/0/0";

function hash160(bytes: Uint8Array) {
  return ripemd160(sha256(bytes));
}

function pubkeyToXclBech32(pubkeyCompressed: Uint8Array) {
  const program = hash160(pubkeyCompressed);
  const words = bech32.toWords(program);
  return bech32.encode(XCL_HRP, [0, ...words]);
}

function normalizeMnemonic(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

// ✅ No Buffer needed
function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function WalletSetupScreen() {
  const router = useRouter();

  const [mode, setMode] = useState<"choose" | "import" | "create">("choose");
  const [mnemonicInput, setMnemonicInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [newPhrase, setNewPhrase] = useState<string | null>(null);

  const valid = useMemo(() => {
    if (mode !== "import") return false;
    const m = normalizeMnemonic(mnemonicInput);
    return m.split(" ").length === 12 && validateMnemonic(m, WORDLIST_EN);
  }, [mode, mnemonicInput]);

  async function finishSetup(mnemonic: string, go = true, xclPath: string = XCL_PATH) {
    // Store single source of truth for both tabs
    await SecureStore.setItemAsync("xcl_mnemonic", mnemonic);

    // Derive and store XCL address
    const seed = mnemonicToSeedSync(mnemonic);
    const root = HDKey.fromMasterSeed(seed);
    const childXcl = root.derive(xclPath);
    if (!childXcl.privateKey) throw new Error("Failed to derive XCL key");

    const pub = secp.getPublicKey(childXcl.privateKey, true);
    const xclAddr = pubkeyToXclBech32(pub);

    await SecureStore.setItemAsync("xcl_address", xclAddr);
    await SecureStore.setItemAsync("xcl_path", xclPath);

    // Optional: derive EVM address (ChaosSnail / EVM)
    const childEvm = root.derive(EVM_PATH);
    if (childEvm.privateKey) {
      const pkHex = "0x" + bytesToHex(childEvm.privateKey);
      const evm = new ethers.Wallet(pkHex).address;
      await SecureStore.setItemAsync("chaos_evm_address", evm);
    }

    if (go) router.replace("/(tabs)/xcl");
  }

  async function importWallet() {
    try {
      setBusy(true);
      const m = normalizeMnemonic(mnemonicInput);

      if (!validateMnemonic(m, WORDLIST_EN)) {
        Alert.alert("Invalid recovery phrase", "Make sure it’s 12 words, spelled correctly, in the right order.");
        return;
      }

      // Phrases created before the switch to coin type 9332 hold funds at the legacy path.
      // Use it if it has history, or if the lookup fails (never hide an existing balance).
      const legacyChild = HDKey.fromMasterSeed(mnemonicToSeedSync(m)).derive(XCL_LEGACY_PATH);
      let xclPath = XCL_PATH;
      if (legacyChild.publicKey) {
        const legacyAddr = pubkeyToXclBech32(legacyChild.publicKey);
        const used = await addressHasHistory(legacyAddr);
        if (used !== false) xclPath = XCL_LEGACY_PATH;
      }

      await SecureStore.setItemAsync("xcl_backup_confirmed", "1"); // they already have the phrase
      await finishSetup(m, true, xclPath);
    } catch (e: any) {
      Alert.alert("Import failed", e?.message || "Could not import wallet.");
    } finally {
      setBusy(false);
    }
  }

  async function createWallet() {
    try {
      setBusy(true);
      // 128 bits entropy → 12 words
      const entropy = await ExpoCrypto.getRandomBytesAsync(16);
      const mnemonic = entropyToMnemonic(entropy, WORDLIST_EN);
      await SecureStore.deleteItemAsync("xcl_backup_confirmed");
      await finishSetup(mnemonic, false);
      // Show the words right away so the backup can't be skipped.
      setNewPhrase(mnemonic);
    } catch (e: any) {
      Alert.alert("Create failed", e?.message || "Could not create wallet.");
    } finally {
      setBusy(false);
    }
  }

  const keyboardOffset = Platform.select({ ios: 80, android: 0, default: 0 });

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={keyboardOffset}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>Wallet Setup</Text>
            <Text style={styles.sub}>Create a new wallet or import your 12-word recovery phrase.</Text>

            {mode === "choose" && (
              <View style={styles.card}>
                <Pressable style={styles.btnPrimary} onPress={() => setMode("create")} disabled={busy}>
                  <Text style={styles.btnText}>{busy ? "…" : "Create New Wallet"}</Text>
                </Pressable>

                <Pressable style={[styles.btn, { marginTop: 10 }]} onPress={() => setMode("import")} disabled={busy}>
                  <Text style={styles.btnText}>Import Wallet</Text>
                </Pressable>
              </View>
            )}

            {mode === "create" && (
              <View style={styles.card}>
                <Text style={styles.label}>Create New Wallet</Text>
                <Text style={styles.sub2}>
                  This generates a brand new 12-word phrase. Make sure you back it up immediately.
                </Text>

                <View style={{ flexDirection: "row", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                  <Pressable style={styles.btnPrimary} onPress={createWallet} disabled={busy}>
                    <Text style={styles.btnText}>{busy ? "Creating…" : "Create"}</Text>
                  </Pressable>
                  <Pressable style={styles.btn} onPress={() => setMode("choose")} disabled={busy}>
                    <Text style={styles.btnText}>Back</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {mode === "import" && (
              <View style={styles.card}>
                <Text style={styles.label}>Import Wallet</Text>
                <Text style={styles.sub2}>Paste your 12 words (spaces or new lines are fine).</Text>

                <TextInput
                  style={[styles.input, { height: 120, textAlignVertical: "top" }]}
                  value={mnemonicInput}
                  onChangeText={setMnemonicInput}
                  placeholder="word1 word2 word3 … word12"
                  placeholderTextColor="#7c7c96"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  importantForAutofill="no"
                  spellCheck={false}
                  multiline
                />

                <View style={{ flexDirection: "row", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                  <Pressable
                    style={[styles.btnPrimary, !valid && styles.btnDisabled]}
                    onPress={importWallet}
                    disabled={!valid || busy}
                  >
                    <Text style={styles.btnText}>{busy ? "Importing…" : "Import"}</Text>
                  </Pressable>

                  <Pressable style={styles.btn} onPress={() => setMode("choose")} disabled={busy}>
                    <Text style={styles.btnText}>Back</Text>
                  </Pressable>
                </View>

                {!valid && mnemonicInput.trim().length > 0 && (
                  <Text style={[styles.sub2, { marginTop: 10, color: "#ffcc66" }]}>
                    Needs a valid 12-word recovery phrase.
                  </Text>
                )}
              </View>
            )}

            <View style={{ height: 40 }} />
          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
      <RecoveryPhraseModal
        phrase={newPhrase}
        onClose={() => {
          setNewPhrase(null);
          router.replace("/(tabs)/xcl");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0b0b12" },
  content: { flexGrow: 1, padding: 16, justifyContent: "center" },
  title: { color: "white", fontSize: 28, fontWeight: "900" },
  sub: { color: "#c9c9d6", marginTop: 8, marginBottom: 14 },
  sub2: { color: "#c9c9d6", marginTop: 6 },

  card: {
    marginTop: 14,
    backgroundColor: "#151525",
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#24243a",
  },
  label: { color: "#c9c9d6", marginBottom: 8, fontWeight: "800" },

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
