// app/(tabs)/browser.tsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { SafeAreaView, View, TextInput, Pressable, Text, Alert, StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { ethers } from "ethers";

import { getChaosWallet, makeChaosProvider, CHAOS_CHAIN_ID, CHAOS_CHAIN_ID_HEX } from "../lib/chaosWallet";

const DEFAULT_URL = "https://projectxcl.com";

const INJECTED_WEB3_PROVIDER = `
(function() {
  if (window.ethereum) return;

  const pending = {};
  let nextId = 1;

  function sendToRN(payload) {
    window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  }

  function onMessage(event) {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || !msg.id) return;

    const p = pending[msg.id];
    if (!p) return;

    delete pending[msg.id];

    if (msg.error) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
  }

  window.addEventListener("message", onMessage);

  const ethereum = {
    isChaosSnail: true,
    isMetaMask: false,
    selectedAddress: null,

    request: ({ method, params }) => {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending[id] = { resolve, reject };
        sendToRN({ id, method, params: params || [] });
      });
    },

    on: function() {},
    removeListener: function() {},
  };

  window.ethereum = ethereum;
  window.web3 = { currentProvider: ethereum };
})();
true;
`;

function tryGetHost(u: string) {
  try {
    return new URL(u).host.toLowerCase();
  } catch {
    return "(unknown)";
  }
}

export default function BrowserTab() {
  const webRef = useRef<WebView>(null);

  const [url, setUrl] = useState(DEFAULT_URL);
  const [currentUrl, setCurrentUrl] = useState(DEFAULT_URL);

  const [wallet, setWallet] = useState<ethers.Wallet | null>(null);
  const [addr, setAddr] = useState<string>("");

  const provider = useMemo(() => makeChaosProvider(), []);

  useEffect(() => {
    (async () => {
      const w = await getChaosWallet();
      setWallet(w);
      setAddr(w?.address ?? "");
    })();
  }, []);

  function replyToWebView(id: number, result: any, error?: string) {
    const payload = JSON.stringify({ id, result, error });
    const js = `window.dispatchEvent(new MessageEvent("message", { data: ${JSON.stringify(payload)} })); true;`;
    webRef.current?.injectJavaScript(js);
  }

  async function confirmConnect(domain: string) {
    return new Promise<boolean>((resolve) => {
      Alert.alert(
        "Connect wallet?",
        `Allow this site to view your address?\n\n${domain}`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Connect", onPress: () => resolve(true) },
        ]
      );
    });
  }

  async function confirmSign(domain: string, preview: string) {
    const snippet = preview.length > 280 ? preview.slice(0, 280) + "…" : preview;
    return new Promise<boolean>((resolve) => {
      Alert.alert(
        "Sign request",
        `Site:\n${domain}\n\nMessage:\n${snippet}`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Sign", onPress: () => resolve(true) },
        ]
      );
    });
  }

  async function confirmTx(domain: string, tx: any) {
    const pretty =
      JSON.stringify(
        {
          to: tx?.to,
          value: tx?.value,
          data: tx?.data ? String(tx.data).slice(0, 80) + (String(tx.data).length > 80 ? "…" : "") : undefined,
        },
        null,
        2
      ) || "";

    return new Promise<boolean>((resolve) => {
      Alert.alert(
        "Send transaction?",
        `Site:\n${domain}\n\n${pretty}`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Send", style: "destructive", onPress: () => resolve(true) },
        ]
      );
    });
  }

  async function handleRpcCall(msg: any) {
    const { id, method, params } = msg || {};
    const domain = tryGetHost(currentUrl);

    if (!id || !method) return;

    if (!wallet) {
      replyToWebView(id, null, "No wallet found. Import or create a wallet first.");
      return;
    }

    const signer = wallet.connect(provider);

    try {
      switch (method) {
        case "eth_requestAccounts": {
          const ok = await confirmConnect(domain);
          if (!ok) throw new Error("User rejected connection");
          return replyToWebView(id, [signer.address]);
        }

        case "eth_accounts":
          return replyToWebView(id, [signer.address]);

        case "eth_chainId":
          return replyToWebView(id, CHAOS_CHAIN_ID_HEX);

        case "wallet_switchEthereumChain": {
          const wanted = params?.[0]?.chainId;
          if (wanted && String(wanted).toLowerCase() !== CHAOS_CHAIN_ID_HEX.toLowerCase()) {
            throw new Error("This wallet only supports ChaosSnail network.");
          }
          return replyToWebView(id, null);
        }

        case "personal_sign": {
          const message = params?.[0];
          if (typeof message !== "string") throw new Error("Invalid personal_sign params");

          const ok = await confirmSign(domain, message);
          if (!ok) throw new Error("User rejected signing");

          const toSign = message.startsWith("0x") ? ethers.getBytes(message) : message;
          const sig = await signer.signMessage(toSign as any);
          return replyToWebView(id, sig);
        }

        case "eth_signTypedData_v4": {
          const typedJson = params?.[1];
          if (typeof typedJson !== "string") throw new Error("Invalid typed data");

          const ok = await confirmSign(domain, typedJson);
          if (!ok) throw new Error("User rejected signing");

          const typed = JSON.parse(typedJson);
          const { domain: d, types, message } = typed;
          if (types?.EIP712Domain) delete types.EIP712Domain;

          const sig = await (signer as any).signTypedData(d, types, message);
          return replyToWebView(id, sig);
        }

        case "eth_sendTransaction": {
          const tx = params?.[0];
          if (!tx) throw new Error("Missing transaction");

          const ok = await confirmTx(domain, tx);
          if (!ok) throw new Error("User rejected transaction");

          const req: ethers.TransactionRequest = {
            to: tx.to,
            data: tx.data,
            value: tx.value ? BigInt(tx.value) : undefined,
            gasLimit: tx.gas ? BigInt(tx.gas) : undefined,
          };

          const sent = await signer.sendTransaction(req);
          return replyToWebView(id, sent.hash);
        }

        default: {
          const result = await provider.send(method, params || []);
          return replyToWebView(id, result);
        }
      }
    } catch (e: any) {
      return replyToWebView(id, null, e?.message || "Request failed");
    }
  }

  function goTo(nextUrl: string) {
    let u = (nextUrl || "").trim();
    if (!u) return;

    if (!u.startsWith("http://") && !u.startsWith("https://")) {
      u = "https://" + u;
    }

    setUrl(u);
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.bar}>
        <TextInput
          style={styles.url}
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://..."
          placeholderTextColor="#8c8ca3"
          onSubmitEditing={() => goTo(url)}
        />

        <Pressable style={styles.btn} onPress={() => goTo(url)}>
          <Text style={styles.btnText}>Go</Text>
        </Pressable>

        <Pressable style={styles.btnPrimary} onPress={() => webRef.current?.reload()}>
          <Text style={styles.btnText}>↻</Text>
        </Pressable>
      </View>

      <View style={styles.hintRow}>
        <Text style={styles.hint}>
          Connected: {addr || "—"} • Chain: {CHAOS_CHAIN_ID}
        </Text>
      </View>

      <WebView
        ref={webRef}
        source={{ uri: url }}
        injectedJavaScriptBeforeContentLoaded={INJECTED_WEB3_PROVIDER}
        onNavigationStateChange={(nav) => setCurrentUrl(nav?.url || url)}
        onMessage={(e) => {
          try {
            handleRpcCall(JSON.parse(e.nativeEvent.data));
          } catch {}
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0b0b12" },

  bar: {
    flexDirection: "row",
    gap: 10,
    padding: 10,
    backgroundColor: "#151525",
    borderBottomWidth: 1,
    borderBottomColor: "#24243a",
    alignItems: "center",
  },
  url: {
    flex: 1,
    backgroundColor: "#0f0f1a",
    color: "white",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2a2a44",
  },
  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#6b4eff", borderRadius: 10 },
  btnText: { color: "white", fontWeight: "800" },

  hintRow: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#24243a",
  },
  hint: { color: "#8c8ca3", fontSize: 12 },
});
