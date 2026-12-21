// app/(tabs)/browser.tsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { SafeAreaView, View, TextInput, Pressable, Text, Alert, StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { ethers } from "ethers";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getChaosWallet, makeChaosProvider, CHAOS_CHAIN_ID, CHAOS_CHAIN_ID_HEX } from "../lib/chaosWallet";
import { useReauth } from "../components/ReauthProvider";

const SITES_KEY = "dapp_connected_sites_v1";
const MAX_UINT = (1n << 256n) - 1n;
const erc20Iface = new ethers.Interface([
  "function approve(address spender, uint256 amount)",
  "function transfer(address to, uint256 amount)",
  "function transferFrom(address from, address to, uint256 amount)",
  "function setApprovalForAll(address operator, bool approved)",
  "function increaseAllowance(address spender, uint256 addedValue)",
]);

/** Plain-language summary of what a dapp transaction does, with warnings. */
function describeTx(tx: any): { text: string; danger: boolean } {
  const lines: string[] = [];
  let danger = false;
  const value = tx?.value ? BigInt(tx.value) : 0n;
  lines.push(`To: ${tx?.to || "(new contract)"}`);
  if (value > 0n) lines.push(`Sends: ${ethers.formatEther(value)} CHAOS`);
  const data = tx?.data ? String(tx.data) : "";
  if (data && data !== "0x") {
    try {
      const parsed = erc20Iface.parseTransaction({ data });
      if (parsed?.name === "approve" || parsed?.name === "increaseAllowance") {
        const amt = BigInt(parsed.args[1]);
        const unlimited = amt >= MAX_UINT / 2n;
        lines.push(`TOKEN APPROVAL for contract ${tx?.to}`);
        lines.push(`Lets ${parsed.args[0]} spend ${unlimited ? "ALL of this token, forever" : amt.toString() + " (raw units)"} from your wallet.`);
        danger = unlimited;
      } else if (parsed?.name === "setApprovalForAll") {
        lines.push(`Lets ${parsed.args[0]} move ALL your items in collection ${tx?.to}.`);
        danger = Boolean(parsed.args[1]);
      } else if (parsed?.name === "transfer") {
        lines.push(`Token transfer of ${BigInt(parsed.args[1]).toString()} raw units to ${parsed.args[0]}`);
      } else if (parsed?.name === "transferFrom") {
        lines.push(`Token transferFrom ${parsed.args[0]} to ${parsed.args[1]}`);
      }
    } catch {
      lines.push(`Contract call ${data.slice(0, 10)} (${(data.length - 2) / 2} bytes of data)`);
    }
  }
  if (danger) lines.unshift("⚠️ Only approve this if you fully trust this site. Scam sites use approvals to drain wallets.");
  return { text: lines.join("\n"), danger };
}

/** personal_sign text as a person would read it (hex that decodes to text is shown as text). */
function readableMessage(message: string): string {
  if (/^0x([0-9a-fA-F]{2})*$/.test(message)) {
    try {
      const text = ethers.toUtf8String(message);
      if (!/[\u0000-\u0008\u000e-\u001f]/.test(text)) return text;
    } catch {}
    return `${message}\n(${(message.length - 2) / 2} bytes of raw data)`;
  }
  return message;
}

const KEY_FIELDS = /^(spender|operator|to|recipient|owner|value|amount|wad|deadline|expiry|expiration|nonce|allowed|token)$/i;

/** Typed data shown field by field: who it is for, then the important fields first, then everything else. */
function describeTyped(typed: any): string {
  const lines: string[] = [];
  const d = typed?.domain || {};
  lines.push(`Type: ${typed?.primaryType || "(unknown)"}`);
  if (d.name) lines.push(`App: ${d.name}${d.version ? " v" + d.version : ""}`);
  if (d.verifyingContract) lines.push(`Contract: ${d.verifyingContract}`);
  const flat: [string, string][] = [];
  const walk = (obj: any, prefix: string) => {
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      for (const k of Object.keys(obj)) walk(obj[k], prefix ? `${prefix}.${k}` : k);
    } else if (Array.isArray(obj)) {
      obj.forEach((v, i) => walk(v, `${prefix}[${i}]`));
    } else {
      let v = String(obj);
      if (/^(deadline|expiry|expiration)$/i.test(prefix.split(".").pop() || "") && /^\d{9,11}$/.test(v)) {
        v += ` (${new Date(Number(v) * 1000).toUTCString()})`;
      }
      if (/^\d+$/.test(v) && BigInt(v) >= MAX_UINT / 2n) v += " (UNLIMITED)";
      flat.push([prefix, v]);
    }
  };
  walk(typed?.message, "");
  const key = flat.filter(([k]) => KEY_FIELDS.test(k.split(".").pop() || ""));
  const rest = flat.filter(([k]) => !KEY_FIELDS.test(k.split(".").pop() || ""));
  if (key.length) lines.push("", "Key details:", ...key.map(([k, v]) => `• ${k}: ${v}`));
  if (rest.length) lines.push("", "Other fields:", ...rest.map(([k, v]) => `• ${k}: ${v}`));
  return lines.join("\n");
}

const DEFAULT_URL = "https://projectxcl.com";

// Each app session gets a secret that only our injected provider (top frame only) knows.
// Requests without it (for example from an embedded frame calling ReactNativeWebView directly)
// are ignored, and every request carries the address of the page that sent it.
const BRIDGE_SECRET = ethers.hexlify(ethers.randomBytes(16));

const INJECTED_WEB3_PROVIDER = `
(function() {
  if (window.ethereum) return;
  if (window.top !== window) return; // never offer the wallet inside frames
  const SECRET = ${JSON.stringify(BRIDGE_SECRET)};

  const pending = {};
  let nextId = 1;

  function sendToRN(payload) {
    payload.secret = SECRET;
    payload.origin = window.location.href;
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
  const [, setCurrentUrl] = useState(DEFAULT_URL); // re-renders on navigation
  const currentUrlRef = useRef(DEFAULT_URL);

  const [wallet, setWallet] = useState<ethers.Wallet | null>(null);
  const [addr, setAddr] = useState<string>("");

  const provider = useMemo(() => makeChaosProvider(), []);
  const { requireAuth } = useReauth();
  const sitesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    AsyncStorage.getItem(SITES_KEY)
      .then((raw) => { sitesRef.current = new Set(raw ? JSON.parse(raw) : []); })
      .catch(() => {});
  }, []);

  function rememberSite(domain: string) {
    sitesRef.current.add(domain);
    AsyncStorage.setItem(SITES_KEY, JSON.stringify([...sitesRef.current])).catch(() => {});
  }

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
          { text: "Connect", onPress: () => resolve(stillOn(domain)) },
        ]
      );
    });
  }

  // Still on the same site? Checked after every prompt, before anything is signed or sent.
  function stillOn(domain: string) {
    return tryGetHost(currentUrlRef.current) === domain;
  }

  // The whole message is shown (Android scrolls long alerts); nothing is cut off.
  async function confirmSign(domain: string, details: string) {
    return new Promise<boolean>((resolve) => {
      Alert.alert(
        "Sign request",
        `Site:\n${domain}\n\n${details}`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Sign", onPress: () => resolve(stillOn(domain)) },
        ]
      );
    });
  }

  async function confirmTx(domain: string, tx: any) {
    const pretty = describeTx(tx).text;

    return new Promise<boolean>((resolve) => {
      Alert.alert(
        "Send transaction?",
        `Site:\n${domain}\n\n${pretty}`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Send", style: "destructive", onPress: () => resolve(stillOn(domain)) },
        ]
      );
    });
  }

  async function handleRpcCall(msg: any, frameUrl: string) {
    const { id, method, params, secret, origin } = msg || {};
    if (!id || !method) return;
    // Only our provider in the top frame knows the secret: anything else is dropped unanswered.
    if (secret !== BRIDGE_SECRET) return;

    // The site is the page that SENT the request, not whatever the address bar shows. It must also be
    // the page the WebView is on now, so a request sent during a navigation can't borrow the new
    // page's connection or name (GHSA-2hqf-6rr5-2923).
    const sender = typeof origin === "string" ? origin : "";
    const domain = tryGetHost(sender);
    if (domain === "(unknown)" || domain !== tryGetHost(frameUrl) || domain !== tryGetHost(currentUrlRef.current)) {
      replyToWebView(id, null, "Request ignored: the page changed while it was being sent.");
      return;
    }

    // The wallet is only offered to secure (https) pages: on plain http anyone on
    // the network could inject requests into the page.
    if (!sender.startsWith("https://") && method !== "eth_chainId") {
      replyToWebView(id, null, "The wallet only works on secure (https) sites.");
      return;
    }
    const connected = sitesRef.current.has(domain);
    const needsConnection = ["personal_sign", "eth_sign", "eth_signTypedData_v4", "eth_sendTransaction"];
    if (needsConnection.includes(method) && !connected) {
      replyToWebView(id, null, "Connect the wallet to this site first.");
      return;
    }

    if (!wallet) {
      replyToWebView(id, null, "No wallet found. Import or create a wallet first.");
      return;
    }

    const signer = wallet.connect(provider);

    try {
      switch (method) {
        case "eth_requestAccounts": {
          if (!connected) {
            const ok = await confirmConnect(domain);
            if (!ok) throw new Error("User rejected connection");
            rememberSite(domain);
          }
          return replyToWebView(id, [signer.address]);
        }

        case "eth_accounts":
          // Sites only learn your address after you connect.
          return replyToWebView(id, connected ? [signer.address] : []);

        case "eth_sign":
          throw new Error("eth_sign is not supported (it can sign anything, including transactions).");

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

          const ok = await confirmSign(domain, "Message:\n" + readableMessage(message));
          if (!ok) throw new Error("User rejected signing");
          if (!(await requireAuth(`Sign a message for ${domain}`))) throw new Error("User rejected signing");

          const toSign = message.startsWith("0x") ? ethers.getBytes(message) : message;
          const sig = await signer.signMessage(toSign as any);
          return replyToWebView(id, sig);
        }

        case "eth_signTypedData_v4": {
          const typedJson = params?.[1];
          if (typeof typedJson !== "string") throw new Error("Invalid typed data");

          const typed = JSON.parse(typedJson);
          const { domain: d, types, message } = typed;
          if (d?.chainId !== undefined && BigInt(d.chainId) !== BigInt(CHAOS_CHAIN_ID)) {
            throw new Error("This signature is for a different network.");
          }
          const isPermit = /permit/i.test(String(typed?.primaryType || ""));
          const preview = (isPermit
            ? "⚠️ PERMIT: this signature lets the site spend your tokens without another approval. Only sign if you fully trust this site.\n\n"
            : "") + describeTyped(typed);

          const ok = await confirmSign(domain, preview);
          if (!ok) throw new Error("User rejected signing");
          if (!(await requireAuth(`Sign for ${domain}`))) throw new Error("User rejected signing");
          if (types?.EIP712Domain) delete types.EIP712Domain;

          const sig = await (signer as any).signTypedData(d, types, message);
          return replyToWebView(id, sig);
        }

        case "eth_sendTransaction": {
          const tx = params?.[0];
          if (!tx) throw new Error("Missing transaction");

          const ok = await confirmTx(domain, tx);
          if (!ok) throw new Error("User rejected transaction");
          if (!(await requireAuth(`Send a transaction for ${domain}`))) throw new Error("User rejected transaction");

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
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly={true}
        onNavigationStateChange={(nav) => {
          currentUrlRef.current = nav?.url || url;
          setCurrentUrl(currentUrlRef.current);
        }}
        onMessage={(e) => {
          try {
            handleRpcCall(JSON.parse(e.nativeEvent.data), e.nativeEvent.url);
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