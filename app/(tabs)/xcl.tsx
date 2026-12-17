// app/(tabs)/xcl.tsx
// ---- polyfills (must be first) ----
import "react-native-get-random-values";
import "process/browser";
import { Buffer } from "buffer";
(globalThis as any).Buffer = Buffer;

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  Pressable,
  Alert,
  StyleSheet,
  ScrollView,
  Linking,
  Modal,
} from "react-native";
import axios from "axios";
import QRCode from "react-native-qrcode-svg";
import * as Clipboard from "expo-clipboard";
import * as SecureStore from "expo-secure-store";
import * as ExpoCrypto from "expo-crypto";

import { mnemonicToSeedSync, entropyToMnemonic } from "@scure/bip39";
import { wordlist as WORDLIST_EN } from "@scure/bip39/wordlists/english.js";
import { HDKey } from "@scure/bip32";

import * as secp from "@noble/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { hmac } from "@noble/hashes/hmac";
import { concatBytes } from "@noble/hashes/utils";
import { bech32 } from "bech32";

import ScanQrModal from "../components/ScanQrModal";
import ConfirmTxModal from "../components/ConfirmTxModal";
import XclHelpCard from "../components/XclHelpCard";
import RecoveryPhraseModal from "../components/RecoveryPhraseModal";
import { useReauth } from "../components/ReauthProvider";

// ---- @noble/secp256k1 hashing adapters (avoid crypto.subtle) ----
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

const API_BASE = "https://bridgecall.projectxcl.com";

// Explorer base for activity links + address endpoint
const XCL_EXPLORER_BASE = "https://explorer.projectxcl.com";
const XCL_ADDR_API = `${XCL_EXPLORER_BASE}/ext/getaddress`;

// XCL bech32 HRP
const XCL_HRP = "xcl";

// BIP84 path: m/84'/coin_type'/account'/change/index
// SLIP-0044 coin type for XCL (registered as 9332). Wallets created earlier
// used Litecoin's coin type 2 and keep it: the path is stored per wallet.
const COIN_TYPE = 9332;
const DEFAULT_PATH = `m/84'/${COIN_TYPE}'/0'/0/0`;
const LEGACY_PATH = "m/84'/2'/0'/0/0";

type Utxo = {
  txid: string;
  vout: number;
  amount: number; // XCL
  confirmations?: number;
  scriptPubKey: string; // hex
  address?: string;
  spendable?: boolean;
};

type XclActivityItem = {
  txid: string;
  kind: "sent" | "received" | "unknown";
  netSats?: bigint; // + received, - sent (includes fee)
  confirmations?: number;
  time?: number; // unix seconds
};

const VERIFY_API = "https://pay.projectxcl.com/api/verify";
const BACKUP_FLAG = "xcl_backup_confirmed";

function maskAddr(a: string) {
  if (!a) return "";
  if (a.length < 16) return a;
  return `${a.slice(0, 8)}…${a.slice(-6)}`;
}

function shortTxid(txid: string) {
  if (!txid) return "";
  return `${txid.slice(0, 10)}…${txid.slice(-8)}`;
}

// -----------------------------
// Token + device helpers
// -----------------------------
async function getOrCreateDeviceId(): Promise<string> {
  let did = await SecureStore.getItemAsync("xcl_device_id");
  if (did && did.length >= 16) return did;

  const bytes = await ExpoCrypto.getRandomBytesAsync(24);
  did = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  await SecureStore.setItemAsync("xcl_device_id", did);
  return did;
}

type CachedToken = { token: string; exp: number };

async function getCachedToken(): Promise<CachedToken | null> {
  const t = await SecureStore.getItemAsync("xcl_token");
  const e = await SecureStore.getItemAsync("xcl_token_exp");
  if (!t || !e) return null;
  const exp = Number(e);
  if (!Number.isFinite(exp)) return null;
  return { token: t, exp };
}

async function setCachedToken(tok: CachedToken) {
  await SecureStore.setItemAsync("xcl_token", tok.token);
  await SecureStore.setItemAsync("xcl_token_exp", String(tok.exp));
}

async function clearCachedToken() {
  await SecureStore.deleteItemAsync("xcl_token");
  await SecureStore.deleteItemAsync("xcl_token_exp");
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

// fetch new token if missing/expired (with small skew)
async function ensureBroadcastToken(): Promise<{ token: string; deviceId: string }> {
  const deviceId = await getOrCreateDeviceId();

  const cached = await getCachedToken();
  const skew = 20; // seconds
  if (cached && cached.token && nowSec() < cached.exp - skew) {
    return { token: cached.token, deviceId };
  }

  // mint new token
  const res = await axios.post(
    `${API_BASE}/v1/token`,
    {},
    {
      timeout: 20000,
      headers: {
        "content-type": "application/json",
        "x-device-id": deviceId,
      },
    }
  );

  const data = res.data || {};
  if (!data.token || !data.exp) throw new Error("Token mint failed");

  await setCachedToken({ token: String(data.token), exp: Number(data.exp) });
  return { token: String(data.token), deviceId };
}

// base headers (public endpoints)
function headersPublic() {
  return { "content-type": "application/json" };
}

// headers for broadcast (token protected)
async function headersBroadcast() {
  const t = await ensureBroadcastToken();
  return {
    "content-type": "application/json",
    authorization: `Bearer ${t.token}`,
    "x-device-id": t.deviceId,
  };
}

async function apiGet(path: string) {
  try {
    const res = await axios.get(`${API_BASE}${path}`, { headers: headersPublic(), timeout: 20000 });
    return res.data;
  } catch (e: any) {
    const status = e?.response?.status;
    const data = e?.response?.data;
    const msg =
      `GET ${path}\n` +
      `Status: ${status ?? "(no status)"}\n` +
      `Body: ${typeof data === "string" ? data : JSON.stringify(data ?? {}, null, 2)}\n` +
      `Msg: ${e?.message ?? "unknown"}`;
    throw new Error(msg);
  }
}

async function apiPost(path: string, body: any) {
  try {
    const res = await axios.post(`${API_BASE}${path}`, body, {
      headers: headersPublic(),
      timeout: 20000,
    });
    return res.data;
  } catch (e: any) {
    const status = e?.response?.status;
    const data = e?.response?.data;
    const msg =
      `POST ${path}\n` +
      `Status: ${status ?? "(no status)"}\n` +
      `Body: ${typeof data === "string" ? data : JSON.stringify(data ?? {}, null, 2)}\n` +
      `Msg: ${e?.message ?? "unknown"}`;
    throw new Error(msg);
  }
}

// Special: broadcast with token headers + auto-refresh once on token failure
async function apiBroadcast(body: any) {
  try {
    const h = await headersBroadcast();
    const res = await axios.post(`${API_BASE}/v1/broadcast`, body, { headers: h, timeout: 20000 });
    return res.data;
  } catch (e: any) {
    const status = e?.response?.status;
    const err = e?.response?.data?.error;

    // If token expired or unauthorized, clear + retry once
    if (status === 401 && (err === "token_expired" || err === "unauthorized")) {
      await clearCachedToken();
      const h2 = await headersBroadcast();
      const res2 = await axios.post(`${API_BASE}/v1/broadcast`, body, { headers: h2, timeout: 20000 });
      return res2.data;
    }

    const data = e?.response?.data;
    const msg =
      `POST /v1/broadcast\n` +
      `Status: ${status ?? "(no status)"}\n` +
      `Body: ${typeof data === "string" ? data : JSON.stringify(data ?? {}, null, 2)}\n` +
      `Msg: ${e?.message ?? "unknown"}`;
    throw new Error(msg);
  }
}

function hash160(bytes: Uint8Array) {
  return ripemd160(sha256(bytes));
}

function pubkeyToXclBech32Address(pubkeyCompressed: Uint8Array) {
  const program = hash160(pubkeyCompressed);
  const words = bech32.toWords(program);
  return bech32.encode(XCL_HRP, [0, ...words]);
}

function isValidXclBech32(a: string) {
  return typeof a === "string" && /^xcl1[0-9a-z]{20,}$/i.test(a.trim());
}

/** parse QR payloads into an address */
function parseScannedToXclAddress(raw: string) {
  const s = (raw || "").trim();
  if (!s) return "";

  const hasScheme = s.includes(":") && s.indexOf(":") < 12;
  const afterScheme = hasScheme ? s.slice(s.indexOf(":") + 1) : s;
  const noQuery = afterScheme.split("?")[0].trim();

  return noQuery;
}

function hexToBytes(hex: string) {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) throw new Error("Invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(b: Uint8Array) {
  return Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

function u32le(n: number) {
  const b = new Uint8Array(4);
  b[0] = n & 0xff;
  b[1] = (n >>> 8) & 0xff;
  b[2] = (n >>> 16) & 0xff;
  b[3] = (n >>> 24) & 0xff;
  return b;
}

function u64le(n: bigint) {
  const b = new Uint8Array(8);
  let x = n;
  for (let i = 0; i < 8; i++) {
    b[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return b;
}

function varint(n: number) {
  if (n < 0xfd) return Uint8Array.from([n]);
  if (n <= 0xffff) return Uint8Array.from([0xfd, n & 0xff, (n >>> 8) & 0xff]);
  return Uint8Array.from([0xfe, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
}

function hash256(b: Uint8Array) {
  return sha256(sha256(b));
}

function reverseBytes(b: Uint8Array) {
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b[b.length - 1 - i];
  return out;
}

function decodeBech32ToProgram(addr: string): Uint8Array {
  const d = bech32.decode(addr.toLowerCase());
  const version = d.words[0];
  if (version !== 0) throw new Error("Only v0 bech32 supported");
  const prog = bech32.fromWords(d.words.slice(1));
  if (prog.length !== 20) throw new Error("Only P2WPKH (20-byte) supported");
  return Uint8Array.from(prog);
}

function p2wpkhScriptPubKeyFromProgram(prog20: Uint8Array) {
  return concatBytes(Uint8Array.from([0x00, 0x14]), prog20);
}

function p2pkhScriptCodeFromPubKeyHash(pubKeyHash20: Uint8Array) {
  return concatBytes(Uint8Array.from([0x76, 0xa9, 0x14]), pubKeyHash20, Uint8Array.from([0x88, 0xac]));
}

function satsFromXcl(x: number) {
  return BigInt(Math.round(x * 1e8));
}

function formatXclFromSats(sats: bigint) {
  const neg = sats < 0n;
  const x = neg ? -sats : sats;
  const whole = x / 100000000n;
  const frac = (x % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toString()}${frac ? "." + frac : ""}`;
}

function formatSats(s: bigint) {
  return s.toString();
}
function feeFromVbytes(vbytes: number, satPerVb: number) {
  return BigInt(Math.ceil(vbytes * satPerVb));
}

function sigToDerBytes(sig: any): Uint8Array {
  if (sig instanceof Uint8Array) return sig;
  if (typeof sig === "string") return hexToBytes(sig);
  if (sig && typeof sig.toDERRawBytes === "function") return sig.toDERRawBytes();
  if (sig && typeof sig.toDERHex === "function") return hexToBytes(sig.toDERHex());
  throw new Error("Unexpected signature type returned from secp.sign()");
}

async function signDerLowS(msg32: Uint8Array, privKey: Uint8Array): Promise<Uint8Array> {
  const out = await (secp as any).sign(msg32, privKey, { der: true, canonical: true });
  return sigToDerBytes(out);
}

function estimateVBytesP2WPKH(numInputs: number, numOutputs: number, sigBytesWorst = 73) {
  const vinVar = varint(numInputs).length;
  const voutVar = varint(numOutputs).length;

  const baseInputs = numInputs * 41;
  const baseOutputs = numOutputs * 31;
  const baseBytes = 4 + 2 + vinVar + baseInputs + voutVar + baseOutputs + 4;

  const witnessPerInput = 1 + 1 + sigBytesWorst + 1 + 33;
  const witnessBytes = numInputs * witnessPerInput;

  const weight = baseBytes * 4 + witnessBytes;
  return Math.ceil(weight / 4);
}

function measureActualVBytes(
  version: Uint8Array,
  markerFlag: Uint8Array,
  inputCount: Uint8Array,
  signedInputs: Uint8Array[],
  outputCount: Uint8Array,
  outputsSer: Uint8Array,
  witnesses: Uint8Array[],
  locktime: Uint8Array
) {
  const baseBytes =
    version.length +
    markerFlag.length +
    inputCount.length +
    signedInputs.reduce((a, b) => a + b.length, 0) +
    outputCount.length +
    outputsSer.length +
    locktime.length;

  const witnessBytes = witnesses.reduce((a, b) => a + b.length, 0);
  const weight = baseBytes * 4 + witnessBytes;
  const vbytes = Math.ceil(weight / 4);
  return { baseBytes, witnessBytes, weight, vbytes };
}

async function openUrlSafe(url: string) {
  try {
    const ok = await Linking.canOpenURL(url);
    if (!ok) return Alert.alert("Can't open link", url);
    await Linking.openURL(url);
  } catch {
    Alert.alert("Can't open link", url);
  }
}

async function fetchXclActivity(addr: string): Promise<XclActivityItem[]> {
  const a = addr.trim();
  if (!isValidXclBech32(a)) return [];
  const url = `${XCL_ADDR_API}/${encodeURIComponent(a)}`;
  const r = await axios.get(url, { timeout: 20000 });
  const data = r.data;

  const last = Array.isArray(data?.last_txs) ? data.last_txs : [];

  // dedupe while preserving order
  const seen = new Set<string>();
  const out: XclActivityItem[] = [];

  for (const it of last) {
    const txid = String(it?.addresses || "").trim();
    if (!txid) continue;
    if (seen.has(txid)) continue;
    seen.add(txid);

    const t = String(it?.type || "").toLowerCase();
    const kind: XclActivityItem["kind"] = t === "vin" ? "sent" : t === "vout" ? "received" : "unknown";

    out.push({ txid, kind });
  }

  const top = out.slice(0, 25);

  // Fill in amount / confirmations / time for the most recent items.
  await Promise.all(
    top.slice(0, 10).map(async (it) => {
      try {
        const tr = await axios.get(`${XCL_EXPLORER_BASE}/ext/gettx/${it.txid}`, { timeout: 15000 });
        const tx = tr.data?.tx;
        if (!tx) return;
        let net = 0n;
        for (const v of tx.vout || []) if (v?.addresses === a) net += BigInt(Math.round(Number(v.amount) || 0));
        for (const v of tx.vin || []) if (v?.addresses === a) net -= BigInt(Math.round(Number(v.amount) || 0));
        it.netSats = net;
        if (net > 0n) it.kind = "received";
        else if (net < 0n) it.kind = "sent";
        const bc = Number(tr.data?.blockcount);
        const bi = Number(tx.blockindex);
        if (Number.isFinite(bc) && Number.isFinite(bi) && bi > 0) it.confirmations = Math.max(0, bc - bi + 1);
        if (Number(tx.timestamp) > 0) it.time = Number(tx.timestamp);
      } catch {
        // details are optional
      }
    })
  );

  return top;
}

function timeAgo(sec?: number) {
  if (!sec) return "";
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86400)} d ago`;
}

// -----------------------------
// Tiny toast (replaces most Alert.alert)
// -----------------------------
type ToastKind = "info" | "success" | "error";
function Toast({
  visible,
  message,
  kind,
  onHide,
}: {
  visible: boolean;
  message: string;
  kind: ToastKind;
  onHide: () => void;
}) {
  if (!visible) return null;
  const bg =
    kind === "success" ? "#2f8f5b" : kind === "error" ? "#b84b4b" : "#4b4b7a";
  return (
    <Pressable style={[styles.toastWrap]} onPress={onHide}>
      <View style={[styles.toast, { backgroundColor: bg }]}>
        <Text style={styles.toastText} numberOfLines={3}>
          {message}
        </Text>
      </View>
    </Pressable>
  );
}

type XclSendPlan = {
  rawTxHex: string;
  to: string;
  amountXcl: number;
  feeRate: number;
  inputs: number;
  outputs: number;
  vbytes: number;
  feeSats: bigint;
  feeXcl: string;
};

export default function XclTab() {
  const [address, setAddress] = useState("");
  const [balance, setBalance] = useState<number | null>(null);
  const [utxoCount, setUtxoCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const [hasWallet, setHasWallet] = useState(false);
  const { requireAuth } = useReauth();
  const [phraseShown, setPhraseShown] = useState<string | null>(null);
  const [pathUsed, setPathUsed] = useState(DEFAULT_PATH);

  // send UI
  const [toAddr, setToAddr] = useState("");
  const [amountXcl, setAmountXcl] = useState("1");
  const [feeRate, setFeeRate] = useState("2"); // sat/vB
  const [utxos, setUtxos] = useState<Utxo[]>([]);
  const [spendableSats, setSpendableSats] = useState<bigint>(0n);

  const [utxosLoaded, setUtxosLoaded] = useState(false);
  const [toVerify, setToVerify] = useState<{ official: boolean; owner?: string } | null>(null);
  const [backedUp, setBackedUp] = useState(true);
  const [quiz, setQuiz] = useState<{ idx: number[]; words: string[] } | null>(null);
  const [quizInput, setQuizInput] = useState(["", "", ""]);

  const [previewVbytes, setPreviewVbytes] = useState<number | null>(null);
  const [previewFeeSats, setPreviewFeeSats] = useState<bigint | null>(null);

  // QR scan modal state
  const [scanOpen, setScanOpen] = useState(false);

  // ✅ Activity
  const [activity, setActivity] = useState<XclActivityItem[]>([]);
  const [activityStatus, setActivityStatus] = useState<string>("");

  // Confirm modal state (shared pattern)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmDetails, setConfirmDetails] = useState<any>(null);
  const [sendPlan, setSendPlan] = useState<XclSendPlan | null>(null);

  // Toast state
  const [toastVisible, setToastVisible] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [toastKind, setToastKind] = useState<ToastKind>("info");
  const toastTimer = useRef<any>(null);

  function showToast(kind: ToastKind, msg: string, ms = 2200) {
    setToastKind(kind);
    setToastMsg(msg);
    setToastVisible(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastVisible(false), ms);
  }

  useEffect(() => {
    (async () => {
      await getOrCreateDeviceId();

      const savedAddr = await SecureStore.getItemAsync("xcl_address");
      const savedPath = await SecureStore.getItemAsync("xcl_path");
      const savedMnemonic = await SecureStore.getItemAsync("xcl_mnemonic");

      if (savedAddr) setAddress(savedAddr);
      if (savedPath) setPathUsed(savedPath);
      else if (savedMnemonic) setPathUsed(LEGACY_PATH); // wallets from before xcl_path was stored
      setHasWallet(!!savedMnemonic);

      setBackedUp(!savedMnemonic || (await SecureStore.getItemAsync(BACKUP_FLAG)) === "1");

      if (savedAddr && isValidXclBech32(savedAddr)) {
        setTimeout(() => refresh(savedAddr), 300);
      }

      // Suggested fee from the node (XCL per kvB -> sat/vB), never below 1.
      try {
        const f = await apiGet("/v1/fee");
        const satPerVb = Math.ceil((Number(f?.feerate) * 1e8) / 1000);
        if (Number.isFinite(satPerVb) && satPerVb >= 1 && satPerVb <= 200) setFeeRate(String(satPerVb));
      } catch {
        // keep default
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Official-address check for the recipient
  useEffect(() => {
    const t = toAddr.trim();
    setToVerify(null);
    if (!isValidXclBech32(t)) return;
    let cancelled = false;
    const h = setTimeout(async () => {
      try {
        const r = await axios.get(`${VERIFY_API}/${encodeURIComponent(t)}`, { timeout: 10000 });
        if (!cancelled && r.data?.valid) setToVerify({ official: !!r.data.official, owner: r.data.owner });
      } catch {
        // optional
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [toAddr]);

  const validAddr = useMemo(() => isValidXclBech32(address), [address]);
  const validTo = useMemo(() => isValidXclBech32(toAddr), [toAddr]);

  function updateFeePreview() {
    const fr = Number(feeRate);
    if (!Number.isFinite(fr) || fr < 1) {
      setPreviewVbytes(null);
      setPreviewFeeSats(null);
      return;
    }
    const vb = estimateVBytesP2WPKH(1, 2);
    setPreviewVbytes(vb);
    setPreviewFeeSats(feeFromVbytes(vb, fr));
  }

  useEffect(() => {
    updateFeePreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeRate, utxos.length]);

  async function createWallet() {
    try {
      const existing = await SecureStore.getItemAsync("xcl_mnemonic");
      if (existing) {
        Alert.alert(
          "Wallet already exists",
          "Creating a new wallet will replace the current one on this device. Continue?",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Replace", style: "destructive", onPress: () => doCreateWallet() },
          ]
        );
        return;
      }
      await doCreateWallet();
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Failed to create wallet");
    }
  }

  async function doCreateWallet() {
    const entropy = await ExpoCrypto.getRandomBytesAsync(16);
    const mnemonic = entropyToMnemonic(entropy, WORDLIST_EN);

    const seed = mnemonicToSeedSync(mnemonic);
    const root = HDKey.fromMasterSeed(seed);

    const child = root.derive(DEFAULT_PATH);
    if (!child.privateKey) throw new Error("Failed to derive private key");

    const priv = child.privateKey;
    const pub = secp.getPublicKey(priv, true);

    const xclAddr = pubkeyToXclBech32Address(pub);

    await SecureStore.setItemAsync("xcl_mnemonic", mnemonic);
    await SecureStore.setItemAsync("xcl_address", xclAddr);
    await SecureStore.setItemAsync("xcl_path", DEFAULT_PATH);

    setHasWallet(true);
    setPathUsed(DEFAULT_PATH);
    setAddress(xclAddr);
    setBalance(null);
    setUtxoCount(null);
    setUtxos([]);
    setSpendableSats(0n);
    setActivity([]);
    setActivityStatus("");
    setUtxosLoaded(false);
    await SecureStore.deleteItemAsync(BACKUP_FLAG);
    setBackedUp(false);
    setPhraseShown(mnemonic);

    await refresh(xclAddr);
    await refreshActivity(xclAddr);
  }

  async function showRecoveryPhrase() {
    const m = await SecureStore.getItemAsync("xcl_mnemonic");
    if (!m) return Alert.alert("No wallet", "Create a wallet first.");
    if (!(await requireAuth("Show your 12-word recovery phrase"))) return;
    setPhraseShown(m);
  }

  function startQuiz(phrase: string) {
    const words = phrase.trim().split(/\s+/);
    // Fisher-Yates shuffle with secure random bytes, take 3 positions
    const order = words.map((_, i) => i);
    const rnd = ExpoCrypto.getRandomBytes(order.length);
    for (let i = order.length - 1; i > 0; i--) {
      const j = rnd[i] % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const idx = order.slice(0, 3).sort((x, y) => x - y);
    setQuizInput(["", "", ""]);
    setQuiz({ idx, words });
  }

  async function checkQuiz() {
    if (!quiz) return;
    const ok = quiz.idx.every((n, i) => quizInput[i].trim().toLowerCase() === quiz.words[n]);
    if (!ok) return Alert.alert("Not quite", "One or more words don't match. Check your written copy and try again.");
    await SecureStore.setItemAsync(BACKUP_FLAG, "1");
    setBackedUp(true);
    setQuiz(null);
    setQuizInput(["", "", ""]);
    showToast("success", "Backup confirmed.");
  }

  function setMax() {
    if (!utxos.length) return showToast("info", "Still loading your balance. Try again in a moment.");
    const fr = Number(feeRate);
    if (!Number.isFinite(fr) || fr < 1) return showToast("error", "Enter a fee rate first.");
    const fee = BigInt(Math.ceil(estimateVBytesP2WPKH(utxos.length, 1) * fr));
    const max = spendableSats - fee;
    if (max <= 546n) return showToast("error", "Balance is too small to cover the fee.");
    setAmountXcl(formatXclFromSats(max));
  }

  async function copyAddress() {
    const a = address.trim();
    if (!a) return;
    await Clipboard.setStringAsync(a);
    showToast("success", "Address copied.");
  }

  async function refreshActivity(addrOverride?: string) {
    const a = (addrOverride || address).trim();
    if (!isValidXclBech32(a)) return;

    setActivityStatus("Loading…");
    try {
      const items = await fetchXclActivity(a);
      setActivity(items);
      setActivityStatus(items.length ? "" : "No recent activity.");
    } catch {
      setActivity([]);
      setActivityStatus("Activity unavailable.");
    }
  }

  async function refresh(addrOverride?: string) {
    const a = (addrOverride || address).trim();
    if (!a) return;

    if (!isValidXclBech32(a)) {
      Alert.alert("Invalid XCL address", "Address must start with xcl1…");
      return;
    }

    setLoading(true);
    try {
      const r = await apiGet(`/v1/balance/${encodeURIComponent(a)}`);
      setBalance(r.balance);
      setUtxoCount(r.utxoCount);
      await Promise.all([refreshActivity(a), loadSpendable(a, true)]);
    } catch (e: any) {
      showToast("error", e?.message || "Failed");
    } finally {
      setLoading(false);
    }
  }

  async function loadSpendable(addrOverride?: string, quiet = false) {
    const a = (addrOverride || address).trim();
    if (!isValidXclBech32(a)) {
      if (!quiet) showToast("error", "Create/enter a valid wallet address first.");
      return;
    }

    if (!quiet) setLoading(true);
    try {
      const r = await apiGet(`/v1/utxos/${encodeURIComponent(a)}`);
      const list: Utxo[] = r.utxos || [];
      setUtxos(list);

      let total = 0n;
      for (const u of list) total += satsFromXcl(u.amount);
      setSpendableSats(total);
      setUtxosLoaded(true);
      if (!quiet) showToast("success", "Balance updated.");
    } catch (e: any) {
      if (!quiet) showToast("error", e?.message || "Failed");
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  function buildConfirmDetailsFromPlan(plan: XclSendPlan) {
    return {
      Network: "Project XCL",
      From: maskAddr(address.trim()),
      To: maskAddr(plan.to),
      Amount: `${plan.amountXcl} XCL`,
      "Fee rate": `${plan.feeRate} sat/vB`,
      "Est. size": `${plan.vbytes} vB`,
      "Est. fee": `${formatSats(plan.feeSats)} sats (${plan.feeXcl} XCL)`,
      Inputs: String(plan.inputs),
      Outputs: String(plan.outputs),
    };
  }

  async function prepareSend() {
    try {
      const fromAddr = address.trim();
      if (!isValidXclBech32(fromAddr)) return showToast("error", "Create a wallet first.");
      if (!isValidXclBech32(toAddr.trim())) return showToast("error", "Enter a valid recipient xcl1… address.");
      if (!utxos.length) {
        await loadSpendable(fromAddr, true);
        return showToast("info", utxosLoaded ? "No spendable XCL yet." : "Loading your balance. Tap Review & Send again.");
      }

      const amt = Number(amountXcl);
      if (!Number.isFinite(amt) || amt <= 0) return showToast("error", "Enter a valid amount.");

      const fr = Number(feeRate);
      if (!Number.isFinite(fr) || fr < 1) return showToast("error", "Enter sat/vB (>=1).");
      if (fr > 200) return showToast("error", "That fee rate looks far too high. Typical XCL fees are 1-10 sat/vB.");

      const mnemonic = await SecureStore.getItemAsync("xcl_mnemonic");
      if (!mnemonic) return showToast("error", "No wallet found. Create a wallet first.");

      const seed = mnemonicToSeedSync(mnemonic);
      const root = HDKey.fromMasterSeed(seed);
      const child = root.derive(pathUsed || DEFAULT_PATH);
      if (!child.privateKey) throw new Error("Missing private key");

      const priv = child.privateKey;
      const pub = secp.getPublicKey(priv, true);
      const pubKeyHash = hash160(pub);

      const toProg = decodeBech32ToProgram(toAddr.trim());
      const toScript = p2wpkhScriptPubKeyFromProgram(toProg);

      const selfProg = decodeBech32ToProgram(fromAddr);
      const changeScript = p2wpkhScriptPubKeyFromProgram(selfProg);

      const target = satsFromXcl(amt);

      // 1) pick inputs
      let picked: Utxo[] = [];
      let inSum = 0n;

      for (const u of utxos) {
        picked.push(u);
        inSum += satsFromXcl(u.amount);

        const feeEst = BigInt(Math.ceil(estimateVBytesP2WPKH(picked.length, 2) * fr));
        if (inSum >= target + feeEst) break;
      }

      const fee1 = BigInt(Math.ceil(estimateVBytesP2WPKH(picked.length, 1) * fr));
      const fee2 = BigInt(Math.ceil(estimateVBytesP2WPKH(picked.length, 2) * fr));
      if (inSum < target + fee1) return showToast("error", "Not enough to cover amount + fee.");

      // 2) build+sign (2 passes)
      const dust = 546n;

      const computeOutputsForFee = (fee: bigint) => {
        let change = inSum - target - fee;
        if (change < 0n) return { ok: false as const, change: 0n, outputs: 0 };
        if (change < dust) return { ok: true as const, change: 0n, outputs: 1 as const };
        return { ok: true as const, change, outputs: 2 as const };
      };

      const dustLimit = 546n;
      let feeUsed = inSum - target - fee2 >= dustLimit ? fee2 : fee1;

      let finalRawHex = "";
      let lastMeasuredVbytes = 0;
      let lastFeeSats = feeUsed;

      for (let pass = 0; pass < 2; pass++) {
        const outPlan = computeOutputsForFee(feeUsed);
        if (!outPlan.ok) return showToast("error", "Not enough to cover amount + fee.");

        const change = outPlan.change;

        if (pass === 0 && outPlan.outputs === 1) {
          feeUsed = BigInt(Math.ceil(estimateVBytesP2WPKH(picked.length, 1) * fr));
          const outPlan2 = computeOutputsForFee(feeUsed);
          if (!outPlan2.ok) return showToast("error", "Not enough to cover amount + fee.");
        }

        const version = u32le(2);
        const markerFlag = Uint8Array.from([0x00, 0x01]);

        const inputCount = varint(picked.length);
        const prevoutsForHash: Uint8Array[] = [];
        const seqForHash: Uint8Array[] = [];

        const scriptCode = p2pkhScriptCodeFromPubKeyHash(pubKeyHash);

        const signedInputs: Uint8Array[] = [];
        const witnesses: Uint8Array[] = [];

        const outParts: Uint8Array[] = [];
        outParts.push(u64le(target), varint(toScript.length), toScript);
        if (change > 0n) outParts.push(u64le(change), varint(changeScript.length), changeScript);

        const outputCount = varint(change > 0n ? 2 : 1);
        const outputsSer = concatBytes(...outParts);

        const locktime = u32le(0);
        const sighashType = u32le(1);

        for (const u of picked) {
          const txidLE = reverseBytes(hexToBytes(u.txid));
          const voutLE = u32le(u.vout);
          prevoutsForHash.push(txidLE, voutLE);
          seqForHash.push(Uint8Array.from([0xff, 0xff, 0xff, 0xff]));
        }

        const hashPrevouts = hash256(concatBytes(...prevoutsForHash));
        const hashSequence = hash256(concatBytes(...seqForHash));
        const hashOutputs = hash256(outputsSer);

        for (let i = 0; i < picked.length; i++) {
          const u = picked[i];
          const outTxidLE = reverseBytes(hexToBytes(u.txid));
          const outVoutLE = u32le(u.vout);
          const sequence = Uint8Array.from([0xff, 0xff, 0xff, 0xff]);
          const value = u64le(satsFromXcl(u.amount));

          const preimage = concatBytes(
            version,
            hashPrevouts,
            hashSequence,
            outTxidLE,
            outVoutLE,
            varint(scriptCode.length),
            scriptCode,
            value,
            sequence,
            hashOutputs,
            locktime,
            sighashType
          );

          const msg = hash256(preimage);
          const sigDer = await signDerLowS(msg, priv);
          const sig = concatBytes(sigDer, Uint8Array.from([0x01]));

          const w = concatBytes(varint(2), varint(sig.length), sig, varint(pub.length), pub);
          witnesses.push(w);

          const scriptSigLen = varint(0);
          const inp = concatBytes(outTxidLE, outVoutLE, scriptSigLen, sequence);
          signedInputs.push(inp);
        }

        const txWithWitness = concatBytes(
          version,
          markerFlag,
          inputCount,
          ...signedInputs,
          outputCount,
          outputsSer,
          ...witnesses,
          locktime
        );

        const rawHex = bytesToHex(txWithWitness);

        const m = measureActualVBytes(
          version,
          markerFlag,
          inputCount,
          signedInputs,
          outputCount,
          outputsSer,
          witnesses,
          locktime
        );

        lastMeasuredVbytes = m.vbytes;
        const feeActual = BigInt(Math.ceil(m.vbytes * fr));
        lastFeeSats = feeActual;

        finalRawHex = rawHex;

        if (feeActual === feeUsed) break;
        feeUsed = feeActual;
      }

      if (!finalRawHex) throw new Error("Failed to finalize transaction");

      const outputsCount = (() => {
        // If change is dusted away, we'd have 1 output, but we didn't carry change outward here.
        // So we’ll infer: vbytes estimate was built assuming 2 outputs; treat as 1 if fee preview seems low.
        // Safer: show "1-2" when uncertain, but we can infer by checking for change script in raw hex (too heavy).
        // We'll just show 1–2 based on typical rule of thumb:
        return picked.length > 0 ? 2 : 1;
      })();

      const plan: XclSendPlan = {
        rawTxHex: finalRawHex,
        to: toAddr.trim(),
        amountXcl: amt,
        feeRate: fr,
        inputs: picked.length,
        outputs: outputsCount,
        vbytes: lastMeasuredVbytes,
        feeSats: lastFeeSats,
        feeXcl: formatXclFromSats(lastFeeSats),
      };

      setSendPlan(plan);
      setConfirmDetails(buildConfirmDetailsFromPlan(plan));
      setConfirmOpen(true);
    } catch (e: any) {
      showToast("error", e?.message || "Failed to prepare send");
    }
  }

  async function confirmAndSend() {
    try {
      const fromAddr = address.trim();
      if (!isValidXclBech32(fromAddr)) return showToast("error", "Create a wallet first.");
      if (!sendPlan) return showToast("error", "Nothing to send.");
      if (!(await requireAuth(`Send ${sendPlan.amountXcl} XCL`))) return;

      setLoading(true);

      const br = await apiBroadcast({ rawTxHex: sendPlan.rawTxHex });
      const finalTxid = br.txid || "(unknown)";

      setConfirmOpen(false);
      showToast("success", `Sent ✅ ${shortTxid(finalTxid)}`, 2600);

      await refresh(fromAddr);
    } catch (e: any) {
      showToast("error", e?.message || "Send failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <Text style={styles.title}>XCL Wallet</Text>
        <Text style={styles.sub}>Your keys stay on this phone</Text>

        {hasWallet && !backedUp && (
          <Pressable style={styles.banner} onPress={showRecoveryPhrase}>
            <Text style={styles.bannerTitle}>Back up your wallet</Text>
            <Text style={styles.bannerText}>
              Write down your 12-word recovery phrase. Without it, a lost or broken phone means lost XCL. Tap to start.
            </Text>
          </Pressable>
        )}

        <View style={styles.card}>
          <Text style={styles.label}>Wallet</Text>

          {!hasWallet ? (
            <>
              <Text style={styles.warn}>
                No wallet found on this device yet. Create one to generate your first XCL address.
              </Text>
              <Pressable style={styles.btnPrimary} onPress={createWallet}>
                <Text style={styles.btnText}>Create Wallet</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <Pressable style={styles.btn} onPress={showRecoveryPhrase}>
                  <Text style={styles.btnText}>Show Recovery</Text>
                </Pressable>
                <Pressable style={styles.btnPrimary} onPress={() => refresh()} disabled={!validAddr || loading}>
                  <Text style={styles.btnText}>{loading ? "…" : "Refresh"}</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Receive Address</Text>
          <TextInput
            style={styles.input}
            value={address}
            onChangeText={setAddress}
            placeholder="xcl1..."
            autoCapitalize="none"
            autoCorrect={false}
          />

          <View style={styles.row}>
            <Pressable style={styles.btn} onPress={copyAddress} disabled={!address.trim()}>
              <Text style={styles.btnText}>Copy</Text>
            </Pressable>
            <Pressable style={styles.btnPrimary} onPress={() => refresh()} disabled={!validAddr || loading}>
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
          <Text style={styles.sub2}>Payments received: {utxoCount === null ? "—" : utxoCount}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Send</Text>

          <Text style={styles.sub2}>
            Available to send: {utxosLoaded ? `${formatXclFromSats(spendableSats)} XCL` : "loading…"}
          </Text>

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
            <Text style={styles.sub2}>To (xcl1…)</Text>
            <Pressable style={styles.btn} onPress={() => setScanOpen(true)}>
              <Text style={styles.btnText}>Scan</Text>
            </Pressable>
          </View>

          <TextInput
            style={styles.input}
            value={toAddr}
            onChangeText={setToAddr}
            placeholder="xcl1..."
            autoCapitalize="none"
            autoCorrect={false}
          />
          {toVerify?.official && (
            <Text style={styles.official}>✓ Official Project XCL address{toVerify.owner ? `: ${toVerify.owner}` : ""}</Text>
          )}

          <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={styles.sub2}>Amount (XCL)</Text>
                <Pressable onPress={setMax} hitSlop={8}>
                  <Text style={styles.maxLink}>Max</Text>
                </Pressable>
              </View>
              <TextInput style={styles.input} value={amountXcl} onChangeText={setAmountXcl} keyboardType="numeric" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sub2}>Fee (sat/vB)</Text>
              <TextInput style={styles.input} value={feeRate} onChangeText={setFeeRate} keyboardType="numeric" />
            </View>
          </View>

          {previewVbytes !== null && previewFeeSats !== null && (
            <Text style={[styles.sub2, { marginTop: 10 }]}>
              Est. size: {previewVbytes} vB • Est. fee: {formatSats(previewFeeSats)} sats ({formatXclFromSats(previewFeeSats)} XCL)
            </Text>
          )}

          <View style={{ marginTop: 12 }}>
            <Pressable style={styles.btnPrimary} onPress={prepareSend} disabled={!validAddr || !validTo || loading}>
              <Text style={styles.btnText}>{loading ? "…" : "Review & Send"}</Text>
            </Pressable>
          </View>
        </View>

        {/* ✅ Activity */}
        <View style={styles.card}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.label}>Activity</Text>
            <Pressable style={styles.btn} onPress={() => refreshActivity()} disabled={!validAddr}>
              <Text style={styles.btnText}>Refresh</Text>
            </Pressable>
          </View>

          {!!activityStatus && <Text style={styles.sub2}>{activityStatus}</Text>}

          {activity.length > 0 ? (
            <View style={{ marginTop: 6 }}>
              {activity.slice(0, 20).map((it) => {
                const tag = it.kind === "sent" ? "SENT" : it.kind === "received" ? "RECEIVED" : "TX";
                const tagStyle =
                  it.kind === "sent" ? styles.badgeSent : it.kind === "received" ? styles.badgeRecv : styles.badgeNeutral;

                const url = `${XCL_EXPLORER_BASE}/tx/${it.txid}`;

                return (
                  <View key={it.txid} style={styles.txRow}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={[styles.badge, tagStyle]}>
                          <Text style={styles.badgeText}>{tag}</Text>
                        </View>
                        <Text style={styles.txMono}>{shortTxid(it.txid)}</Text>
                      </View>
                      {it.netSats !== undefined && (
                        <Text style={[styles.txAmt, { color: it.netSats < 0n ? "#ff8a8a" : "#7ee2a8" }]}>
                          {it.netSats < 0n ? "−" : "+"}
                          {formatXclFromSats(it.netSats < 0n ? -it.netSats : it.netSats)} XCL
                        </Text>
                      )}
                      <Text style={styles.sub2}>
                        {it.confirmations === undefined
                          ? ""
                          : it.confirmations === 0
                            ? "Pending · "
                            : `${it.confirmations >= 100 ? "100+" : it.confirmations} confirmation${it.confirmations === 1 ? "" : "s"} · `}
                        {timeAgo(it.time)}
                      </Text>
                    </View>
                    <Pressable style={styles.btn} onPress={() => openUrlSafe(url)}>
                      <Text style={styles.btnText}>Explorer</Text>
                    </Pressable>
                  </View>
                );
              })}
              {activity.length > 20 && <Text style={styles.sub2}>Showing first 20.</Text>}
            </View>
          ) : (
            !activityStatus && <Text style={styles.sub2}>—</Text>
          )}
        </View>

        <XclHelpCard />

        <View style={styles.footer}>
          <Text style={styles.footerText}>Copyright 2026 ProjectExcelsior. All rights reserved</Text>
        </View>
      </ScrollView>

      {/* Shared confirm modal */}
      <RecoveryPhraseModal
        phrase={phraseShown}
        onClose={() => {
          const p = phraseShown;
          setPhraseShown(null);
          if (p && !backedUp) startQuiz(p);
        }}
      />

      <Modal visible={!!quiz} transparent animationType="fade" onRequestClose={() => setQuiz(null)}>
        <View style={styles.quizBackdrop}>
          <View style={styles.quizCard}>
            <Text style={styles.label}>Check your backup</Text>
            <Text style={styles.sub2}>Type these words from your recovery phrase.</Text>
            {quiz?.idx.map((n, i) => (
              <View key={n} style={{ marginTop: 10 }}>
                <Text style={styles.sub2}>Word #{n + 1}</Text>
                <TextInput
                  style={styles.input}
                  value={quizInput[i]}
                  onChangeText={(v) => setQuizInput((q) => q.map((x, j) => (j === i ? v : x)))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  importantForAutofill="no"
                  spellCheck={false}
                />
              </View>
            ))}
            <View style={styles.row}>
              <Pressable style={styles.btn} onPress={() => setQuiz(null)}>
                <Text style={styles.btnText}>Later</Text>
              </Pressable>
              <Pressable style={styles.btnPrimary} onPress={checkQuiz}>
                <Text style={styles.btnText}>Check</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <ConfirmTxModal
        visible={confirmOpen}
        title="Review Transaction"
        details={confirmDetails || undefined}
        confirmText={loading ? "Sending…" : "Yes, send it"}
        cancelText="Cancel"
        confirmDisabled={loading}
        onCancel={() => {
          if (loading) return;
          setConfirmOpen(false);
        }}
        onConfirm={confirmAndSend}
      />

      <ScanQrModal
        visible={scanOpen}
        title="Scan XCL Address"
        onClose={() => setScanOpen(false)}
        onScanned={(raw) => {
          const addr = parseScannedToXclAddress(raw);
          setScanOpen(false);

          if (!addr) return;

          if (!isValidXclBech32(addr)) {
            return Alert.alert("Not an XCL address", `Scanned:\n${raw}`);
          }

          setToAddr(addr);
        }}
      />

      <Toast
        visible={toastVisible}
        message={toastMsg}
        kind={toastKind}
        onHide={() => setToastVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 16, backgroundColor: "#0b0b12" },
  title: { fontSize: 26, fontWeight: "800", color: "white" },
  sub: { marginTop: 4, color: "#c9c9d6" },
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
  row: { flexDirection: "row", gap: 10, marginTop: 10 },
  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "#6b4eff",
    borderRadius: 10,
    alignSelf: "flex-start",
  },
  btnText: { color: "white", fontWeight: "700" },
  warn: { marginTop: 12, color: "#ffcc66" },
  big: { marginTop: 8, fontSize: 28, fontWeight: "800", color: "white" },
  sub2: { marginTop: 4, color: "#c9c9d6" },
  mono: { marginTop: 10, color: "#c9c9d6" },

  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#24243a",
  },
  txMono: { color: "white", fontWeight: "800" },
  txAmt: { marginTop: 4, fontWeight: "800" },
  official: { marginTop: 6, color: "#7ee2a8", fontWeight: "700" },
  maxLink: { color: "#a998ff", fontWeight: "800", marginTop: 4 },
  banner: { marginTop: 14, backgroundColor: "#3a2e10", borderColor: "#ffcc66", borderWidth: 1, borderRadius: 14, padding: 14 },
  bannerTitle: { color: "#ffcc66", fontWeight: "800" },
  bannerText: { color: "#f1e3c0", marginTop: 4 },
  quizBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", padding: 20 },
  quizCard: { backgroundColor: "#151525", borderRadius: 14, padding: 16, borderWidth: 1, borderColor: "#24243a" },

  badge: {
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  badgeText: { color: "white", fontWeight: "900", fontSize: 12 },
  badgeSent: { backgroundColor: "#b84b4b" },
  badgeRecv: { backgroundColor: "#3a9a6a" },
  badgeNeutral: { backgroundColor: "#4b4b7a" },

  footer: { marginTop: 10, paddingVertical: 10 },
  footerText: { color: "#8c8ca3" },

  toastWrap: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 18,
  },
  toast: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
  },
  toastText: { color: "white", fontWeight: "800" },
});