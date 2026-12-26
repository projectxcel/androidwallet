// app/(tabs)/chaos.tsx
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
  Image,
  Linking,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Clipboard from "expo-clipboard";
import AsyncStorage from "@react-native-async-storage/async-storage";
import QRCode from "react-native-qrcode-svg";
import axios from "axios";
import { mnemonicToSeedSync } from "@scure/bip39";
import { HDKey } from "@scure/bip32";
import { ethers } from "ethers";

import ScanQrModal from "../components/ScanQrModal";
import ConfirmTxModal from "../components/ConfirmTxModal";
import { useReauth } from "../components/ReauthProvider";

// -------- CHAOSSnail config --------
const CHAOS_RPC = "https://rpc.chaossnail.com";
const CHAOS_CHAIN_ID = 13371337;
const CHAOS_SYMBOL = "CHAOS";
const EXPLORER_BASE = "https://explorer.chaossnail.com";

// Official bridged wXCL token (Wrapped XCL, 18 decimals)
const WXCL_ADDRESS = "0xe0Bc89DD2236a8705CDb4D625961c498b0802AF0";

// Early "ProjectExcelsior" (XCL) test token made before the bridge. Not backed, not part of Project XCL.
const OLD_TEST_XCL_ADDRESS = "0x2680065A29699B044497034c140b39fb331Db317";

// wXCL metadata is pinned in the app so it never depends on explorer data.
const WXCL_META = { symbol: "wXCL", name: "Wrapped XCL", decimals: 18 } as const;

function isWxcl(address: string) {
  return address.toLowerCase() === WXCL_ADDRESS.toLowerCase();
}

// "official" = the real wXCL; "lookalike" = another contract using an XCL-style symbol or name
function tokenTrust(t: { address: string; symbol?: string; name?: string }): "official" | "lookalike" | "none" {
  if (t.address.toLowerCase() === WXCL_ADDRESS.toLowerCase()) return "official";
  if (t.address.toLowerCase() === OLD_TEST_XCL_ADDRESS.toLowerCase()) return "lookalike";
  const sym = String(t.symbol || "").trim().toLowerCase();
  const name = String(t.name || "").trim().toLowerCase();
  if (/^w?xcl\b/.test(sym) || name.includes("wrapped xcl")) return "lookalike";
  return "none";
}

// Derivation path for EVM
const EVM_PATH = "m/44'/60'/0'/0/0";

// Storage keys
const CHAOS_TOKENS_KEY = "chaos_tokens_manual"; // manual-only list
const CHAOS_TOKENS_EXPLORER_KEY = "chaos_tokens_explorer"; // explorer-derived list

// Minimal ERC-20 ABI
const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

// -------- helpers --------
function shortAddr(a: string) {
  if (!a) return "";
  return a.slice(0, 6) + "…" + a.slice(-4);
}
function isHexAddress(a: string) {
  try {
    return ethers.isAddress(a);
  } catch {
    return false;
  }
}
function ipfsToHttp(uri: string) {
  if (!uri) return uri;
  if (uri.startsWith("ipfs://")) {
    const path = uri.replace("ipfs://", "");
    return `https://ipfs.io/ipfs/${path}`;
  }
  return uri;
}
function normalizeDataImage(uri: string) {
  const s = (uri || "").trim();
  if (!s) return "";
  return s;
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

function safeStr(x: any) {
  if (x === null || x === undefined) return "";
  return String(x);
}

function shortHash(h: string) {
  if (!h) return "";
  return h.slice(0, 10) + "…" + h.slice(-8);
}

/** parse QR payloads into an EVM address */
function parseScannedToEvmAddress(raw: string) {
  const s = (raw || "").trim();
  if (!s) return "";

  let out = s;

  if (s.toLowerCase().startsWith("ethereum:")) {
    out = s.slice("ethereum:".length);
  } else if (s.includes(":") && s.indexOf(":") < 12) {
    out = s.slice(s.indexOf(":") + 1);
  }

  out = out.split("?")[0].trim();
  return out;
}

// ---- Tokens: Blockscout token balances ----
async function fetchTokenBalancesSafe(address: string) {
  const a = address.trim();
  if (!isHexAddress(a)) return { items: [] as any[], softError: true, status: 400 };

  const url = `${EXPLORER_BASE}/api/v2/addresses/${a}/token-balances`;
  try {
    const r = await axios.get(url, { timeout: 20000 });
    const data = r.data;
    const items = Array.isArray(data) ? data : data?.items;
    if (Array.isArray(items)) return { items, softError: false };
    return { items: [], softError: false };
  } catch (e: any) {
    const status = e?.response?.status;
    const msg = e?.message || "token_balances_failed";
    return { items: [], softError: true, status, msg };
  }
}

type ImportedToken = {
  address: string;
  symbol?: string;
  decimals?: number;
  name?: string;
  iconUrl?: string;
  source?: "explorer" | "manual";
};

function mergeTokens(explorerTokens: ImportedToken[], manualTokens: ImportedToken[]) {
  const out: ImportedToken[] = [];
  const seen = new Set<string>();

  for (const t of explorerTokens) {
    const key = (t.address || "").toLowerCase();
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }

  for (const t of manualTokens) {
    const key = (t.address || "").toLowerCase();
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }

  return out;
}

// ---- NFTs: Blockscout v2 endpoint (preferred) ----
async function fetchNftsV2Safe(address: string, pageParams?: any) {
  const a = address.trim();
  if (!isHexAddress(a)) return { items: [] as any[], next: null as any, softError: true, status: 400 };

  const base = `${EXPLORER_BASE}/api/v2/addresses/${a}/nft?type=ERC-721%2CERC-404%2CERC-1155`;

  const qp = new URLSearchParams();
  if (pageParams && typeof pageParams === "object") {
    for (const [k, v] of Object.entries(pageParams)) {
      if (v === null || v === undefined) continue;
      qp.set(k, String(v));
    }
  }
  const url = qp.toString() ? `${base}&${qp.toString()}` : base;

  try {
    const r = await axios.get(url, { timeout: 20000 });
    const data = r.data;

    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    const next = data?.next_page_params ?? null;

    return { items, next, softError: false };
  } catch (e: any) {
    const status = e?.response?.status;
    const msg = e?.message || "nft_fetch_failed";
    return { items: [] as any[], next: null as any, softError: true, status, msg };
  }
}

type SendAsset =
  | { kind: "native"; label: string }
  | { kind: "erc20"; label: string; address: string; decimals: number; symbol: string };

type ChaosTxItem = {
  hash: string;
  timestamp?: string;
  status?: string;
  from?: string;
  to?: string;
  display: string;
};

function buildChaosTxDisplay(tx: any): { display: string } {
  const valueWeiStr = safeStr(tx?.value);
  try {
    const v = BigInt(valueWeiStr || "0");
    if (v > 0n) {
      return { display: `${ethers.formatEther(v)} ${CHAOS_SYMBOL}` };
    }
  } catch {}

  const transfers = Array.isArray(tx?.token_transfers) ? tx.token_transfers : [];
  if (transfers.length > 0) {
    const t0 = transfers[0];
    const sym = t0?.token?.symbol || "TOKEN";
    const decimals = Number(t0?.total?.decimals || 18);
    const raw = safeStr(t0?.total?.value || "0");
    try {
      const amt = ethers.formatUnits(raw, decimals);
      return { display: `${amt} ${sym}` };
    } catch {
      return { display: `${raw} ${sym}` };
    }
  }

  const method = safeStr(tx?.method || tx?.decoded_input?.method_call || "tx");
  return { display: method };
}

async function fetchChaosActivity(addr: string, pageParams?: any) {
  const a = addr.trim();
  if (!isHexAddress(a)) return { items: [] as ChaosTxItem[], next: null as any };

  const base = `${EXPLORER_BASE}/api/v2/addresses/${a}/transactions`;

  const qp = new URLSearchParams();
  if (pageParams && typeof pageParams === "object") {
    for (const [k, v] of Object.entries(pageParams)) {
      if (v === null || v === undefined) continue;
      qp.set(k, String(v));
    }
  }
  const url = qp.toString() ? `${base}?${qp.toString()}` : base;

  const r = await axios.get(url, { timeout: 20000 });
  const data = r.data;

  const rawItems = Array.isArray(data?.items) ? data.items : [];
  const next = data?.next_page_params ?? null;

  const items: ChaosTxItem[] = rawItems.slice(0, 25).map((tx: any) => {
    const from = safeStr(tx?.from?.hash || tx?.from);
    const to = safeStr(tx?.to?.hash || tx?.to);
    const { display } = buildChaosTxDisplay(tx);

    return {
      hash: safeStr(tx?.hash),
      timestamp: safeStr(tx?.timestamp),
      status: safeStr(tx?.status),
      from,
      to,
      display,
    };
  });

  return { items, next };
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

type ChaosSendPlan =
  | {
      kind: "native";
      to: string;
      valueWei: bigint;
      gasLimit: bigint;
      gasPriceWei: bigint;
      feeWei: bigint;
    }
  | {
      kind: "erc20";
      tokenAddress: string;
      tokenSymbol: string;
      tokenDecimals: number;
      to: string;
      amountUnits: bigint;
      gasLimit: bigint;
      gasPriceWei: bigint;
      feeWei: bigint;
    };

export default function ChaosTab() {
  const { requireAuth } = useReauth();
  const [evmAddress, setEvmAddress] = useState("");
  const [wallet, setWallet] = useState<ethers.Wallet | null>(null);

  const [chaosBal, setChaosBal] = useState<string>("—");
  const [loading, setLoading] = useState(false);

  const [importAddr, setImportAddr] = useState("");
  const [tokens, setTokens] = useState<ImportedToken[]>([]);
  const [tokenBals, setTokenBals] = useState<Record<string, string>>({});

  const [nfts, setNfts] = useState<any[]>([]);
  const [nftStatus, setNftStatus] = useState<string>("");
  const [nftNext, setNftNext] = useState<any>(null);

  const [activity, setActivity] = useState<ChaosTxItem[]>([]);
  const [activityStatus, setActivityStatus] = useState<string>("");
  const [activityNext, setActivityNext] = useState<any>(null);

  // Send UI
  const [sendTo, setSendTo] = useState("");
  const [sendAmt, setSendAmt] = useState("");
  const [assetKey, setAssetKey] = useState<string>("native"); // "native" | tokenAddressLower
  const [gasHint, setGasHint] = useState<string>("");

  const [scanOpen, setScanOpen] = useState(false);

  // Confirm modal state (shared pattern)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmDetails, setConfirmDetails] = useState<any>(null);
  const [sendPlan, setSendPlan] = useState<ChaosSendPlan | null>(null);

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

  const provider = useMemo(() => {
    return new ethers.JsonRpcProvider(CHAOS_RPC, {
      chainId: CHAOS_CHAIN_ID,
      name: "chaossnail",
    });
  }, []);

  // Token list comes from explorer + manual merge. No hardwired wXCL.
  const assets: SendAsset[] = useMemo(() => {
    const list: SendAsset[] = [{ kind: "native", label: `Native (${CHAOS_SYMBOL})` }];

    for (const t of tokens) {
      if (!t.address || !isHexAddress(t.address)) continue;
      const pinned = isWxcl(t.address);
      const symbol = pinned ? WXCL_META.symbol : t.symbol || "TOKEN";
      list.push({
        kind: "erc20",
        label: `${symbol} (${shortAddr(t.address)})`,
        address: t.address,
        decimals: pinned ? WXCL_META.decimals : typeof t.decimals === "number" ? t.decimals : 18,
        symbol,
      });
    }
    return list;
  }, [tokens]);

  useEffect(() => {
    (async () => {
      const mnemonic = await SecureStore.getItemAsync("xcl_mnemonic");
      if (!mnemonic) return;

      const seed = mnemonicToSeedSync(mnemonic);
      const root = HDKey.fromMasterSeed(seed);
      const child = root.derive(EVM_PATH);
      if (!child.privateKey) return;

      const pkHex = "0x" + Buffer.from(child.privateKey).toString("hex");
      const w = new ethers.Wallet(pkHex, provider);

      setWallet(w);
      setEvmAddress(w.address);

      // Load manual tokens
      let manualTokens: ImportedToken[] = [];
      try {
        const savedManual = await AsyncStorage.getItem(CHAOS_TOKENS_KEY);
        if (savedManual) {
          const parsed = JSON.parse(savedManual);
          if (Array.isArray(parsed)) manualTokens = parsed;
        }
      } catch {}

      // Load cached explorer tokens
      let explorerTokens: ImportedToken[] = [];
      try {
        const savedExplorer = await AsyncStorage.getItem(CHAOS_TOKENS_EXPLORER_KEY);
        if (savedExplorer) {
          const parsed = JSON.parse(savedExplorer);
          if (Array.isArray(parsed)) explorerTokens = parsed;
        }
      } catch {}

      const merged = mergeTokens(explorerTokens, manualTokens);
      if (merged.length) setTokens(merged);

      await refreshAll(w.address, merged);
      await refreshActivity(w.address);
      await refreshNfts(w.address);

      await refreshTokensFromExplorer(w.address);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveManualTokens(nextManual: ImportedToken[]) {
    const manualOnly = nextManual
      .map((t) => ({ ...t, source: t.source || "manual" }))
      .filter((t) => (t.source || "manual") === "manual");

    await AsyncStorage.setItem(CHAOS_TOKENS_KEY, JSON.stringify(manualOnly));

    let explorerTokens: ImportedToken[] = [];
    try {
      const savedExplorer = await AsyncStorage.getItem(CHAOS_TOKENS_EXPLORER_KEY);
      if (savedExplorer) {
        const parsed = JSON.parse(savedExplorer);
        if (Array.isArray(parsed)) explorerTokens = parsed;
      }
    } catch {}

    const merged = mergeTokens(explorerTokens, manualOnly);
    setTokens(merged);

    return merged;
  }

  async function refreshTokensFromExplorer(addrOverride?: string) {
    const a = (addrOverride || evmAddress).trim();
    if (!isHexAddress(a)) return;

    const got = await fetchTokenBalancesSafe(a);
    if (got?.softError) return;

    const explorerTokens: ImportedToken[] = (got.items || [])
      .map((row: any) => {
        const token = row?.token;
        if (!token?.address_hash) return null;

        const type = String(token?.type || "").toUpperCase();
        if (type && type !== "ERC-20") return null;

        const address = String(token.address_hash);
        const symbol = token?.symbol ? String(token.symbol) : undefined;
        const name = token?.name ? String(token.name) : undefined;
        const decimals = token?.decimals !== undefined ? Number(token.decimals) : undefined;
        const iconUrl = token?.icon_url ? String(token.icon_url) : undefined;

        return {
          address,
          symbol,
          name,
          decimals: Number.isFinite(decimals) ? decimals : undefined,
          iconUrl,
          source: "explorer" as const,
        };
      })
      .filter(Boolean) as ImportedToken[];

    await AsyncStorage.setItem(CHAOS_TOKENS_EXPLORER_KEY, JSON.stringify(explorerTokens));

    let manualTokens: ImportedToken[] = [];
    try {
      const savedManual = await AsyncStorage.getItem(CHAOS_TOKENS_KEY);
      if (savedManual) {
        const parsed = JSON.parse(savedManual);
        if (Array.isArray(parsed)) manualTokens = parsed;
      }
    } catch {}

    const merged = mergeTokens(explorerTokens, manualTokens);
    setTokens(merged);

    await refreshAll(a, merged);
  }

  async function copyAddress() {
    if (!evmAddress) return;
    await Clipboard.setStringAsync(evmAddress);
    showToast("success", "Address copied.");
  }

  async function refreshActivity(addrOverride?: string) {
    const a = (addrOverride || evmAddress).trim();
    if (!isHexAddress(a)) return;

    setActivityStatus("Loading…");
    try {
      const { items, next } = await fetchChaosActivity(a);
      setActivity(items);
      setActivityNext(next);
      setActivityStatus(items.length ? "" : "No recent activity.");
    } catch {
      setActivity([]);
      setActivityNext(null);
      setActivityStatus("Activity unavailable.");
    }
  }

  async function loadMoreActivity() {
    const a = evmAddress.trim();
    if (!isHexAddress(a)) return;
    if (!activityNext) return;

    try {
      setActivityStatus("Loading more…");
      const { items, next } = await fetchChaosActivity(a, activityNext);

      const seen = new Set(activity.map((x) => x.hash));
      const merged = [...activity];
      for (const it of items) {
        if (!it.hash) continue;
        if (seen.has(it.hash)) continue;
        seen.add(it.hash);
        merged.push(it);
      }

      setActivity(merged);
      setActivityNext(next);
      setActivityStatus("");
    } catch {
      setActivityStatus("");
    }
  }

  async function refreshNfts(addrOverride?: string) {
    const a = (addrOverride || evmAddress).trim();
    if (!isHexAddress(a)) return;

    setNftStatus("Loading NFTs…");
    try {
      const { items, next, softError, status } = await fetchNftsV2Safe(a);

      if (softError) {
        setNfts([]);
        setNftNext(null);
        setNftStatus(`NFTs unavailable (HTTP ${status ?? "?"}).`);
        return;
      }

      setNfts(Array.isArray(items) ? items : []);
      setNftNext(next ?? null);
      setNftStatus(items?.length ? "" : "No NFTs found.");
    } catch {
      setNfts([]);
      setNftNext(null);
      setNftStatus("NFTs unavailable.");
    }
  }

  async function loadMoreNfts() {
    const a = evmAddress.trim();
    if (!isHexAddress(a)) return;
    if (!nftNext) return;

    try {
      setNftStatus("Loading more…");
      const { items, next, softError, status } = await fetchNftsV2Safe(a, nftNext);

      if (softError) {
        setNftStatus(`NFTs unavailable (HTTP ${status ?? "?"}).`);
        return;
      }

      const seen = new Set(nfts.map((x: any) => safeStr(x?.id)));
      const merged = [...nfts];
      for (const it of items || []) {
        const id = safeStr(it?.id);
        if (!id) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        merged.push(it);
      }

      setNfts(merged);
      setNftNext(next ?? null);
      setNftStatus("");
    } catch {
      setNftStatus("");
    }
  }

  async function refreshAll(addrOverride?: string, tokensOverride?: ImportedToken[]) {
    const a = (addrOverride || evmAddress).trim();
    if (!a) return;

    const tokenList = tokensOverride ?? tokens;

    setLoading(true);
    try {
      const bal = await provider.getBalance(a);
      setChaosBal(ethers.formatEther(bal));

      const nextBals: Record<string, string> = {};
      for (const t of tokenList) {
        if (!isHexAddress(t.address)) continue;
        try {
          const c = new ethers.Contract(t.address, ERC20_ABI, provider);
          // Decimals and symbol come from the contract itself (pinned for wXCL), never the explorer.
          const decimals = isWxcl(t.address) ? WXCL_META.decimals : Number(await c.decimals());
          const sym = isWxcl(t.address) ? WXCL_META.symbol : String(await c.symbol());
          const b = await c.balanceOf(a);
          nextBals[t.address.toLowerCase()] = `${ethers.formatUnits(b, decimals)} ${sym}`;
        } catch {
          nextBals[t.address.toLowerCase()] = "—";
        }
      }
      setTokenBals(nextBals);

      await refreshActivity(a);
    } catch (e: any) {
      showToast("error", e?.message ?? "Failed to refresh");
    } finally {
      setLoading(false);
    }
  }

  async function importToken() {
    const a = importAddr.trim();
    if (!isHexAddress(a)) return showToast("error", "Enter a valid ERC-20 contract address (0x…).");

    // Prevent manual-importing wXCL (explorer will list it if you hold it)
    if (a.toLowerCase() === WXCL_ADDRESS.toLowerCase()) {
      setImportAddr("");
      return showToast("info", "wXCL will appear automatically if you hold it.");
    }

    const lower = a.toLowerCase();
    if (tokens.some((t) => t.address.toLowerCase() === lower)) {
      setImportAddr("");
      return showToast("info", "That token is already in your list.");
    }

    setLoading(true);
    try {
      const c = new ethers.Contract(a, ERC20_ABI, provider);
      const [name, symbol, decimals] = await Promise.all([c.name(), c.symbol(), c.decimals()]);

      const manualAdd: ImportedToken = { address: a, name, symbol, decimals, source: "manual" };

      let manualTokens: ImportedToken[] = [];
      try {
        const savedManual = await AsyncStorage.getItem(CHAOS_TOKENS_KEY);
        if (savedManual) {
          const parsed = JSON.parse(savedManual);
          if (Array.isArray(parsed)) manualTokens = parsed;
        }
      } catch {}

      const nextManual = [manualAdd, ...manualTokens];
      const merged = await saveManualTokens(nextManual);

      setImportAddr("");
      await refreshAll(undefined, merged);
      showToast("success", `Imported ${symbol}`);
    } catch {
      showToast("error", "Could not read token metadata. Make sure it’s a valid ERC-20 on ChaosSnail.");
    } finally {
      setLoading(false);
    }
  }

  async function removeToken(addr: string) {
    let manualTokens: ImportedToken[] = [];
    try {
      const savedManual = await AsyncStorage.getItem(CHAOS_TOKENS_KEY);
      if (savedManual) {
        const parsed = JSON.parse(savedManual);
        if (Array.isArray(parsed)) manualTokens = parsed;
      }
    } catch {}

    const nextManual = manualTokens.filter((t) => t.address.toLowerCase() !== addr.toLowerCase());
    const merged = await saveManualTokens(nextManual);
    await refreshAll(undefined, merged);
    showToast("info", "Removed token.");
  }

  function buildConfirmDetailsFromPlan(plan: ChaosSendPlan) {
    const feeEth = ethers.formatEther(plan.feeWei);
    const gasPriceGwei = ethers.formatUnits(plan.gasPriceWei, "gwei");

    if (plan.kind === "native") {
      return {
        Network: "ChaosSnail",
        From: shortAddr(wallet?.address || ""),
        To: shortAddr(plan.to),
        Asset: CHAOS_SYMBOL,
        Amount: `${ethers.formatEther(plan.valueWei)} ${CHAOS_SYMBOL}`,
        "Gas limit": plan.gasLimit.toString(),
        "Gas price": `${gasPriceGwei} gwei`,
        "Est. fee": `${feeEth} ${CHAOS_SYMBOL}`,
      };
    }

    return {
      Network: "ChaosSnail",
      From: shortAddr(wallet?.address || ""),
      To: shortAddr(plan.to),
      Asset: isWxcl(plan.tokenAddress) ? `${plan.tokenSymbol} (official wXCL)` : plan.tokenSymbol,
      "Token contract": plan.tokenAddress,
      Amount: `${ethers.formatUnits(plan.amountUnits, plan.tokenDecimals)} ${plan.tokenSymbol}`,
      "Gas limit": plan.gasLimit.toString(),
      "Gas price": `${gasPriceGwei} gwei`,
      "Est. fee": `${feeEth} ${CHAOS_SYMBOL}`,
    };
  }

  async function prepareSend() {
    try {
      if (!wallet) return showToast("error", "No wallet found. Create/import XCL wallet first.");

      const to = sendTo.trim();
      if (!isHexAddress(to)) return showToast("error", "Recipient must be a valid 0x… EVM address.");

      const amtStr = sendAmt.trim();
      if (!amtStr) return showToast("error", "Enter an amount.");

      setLoading(true);
      setGasHint("");

      let selected: SendAsset | null = null;

      if (assetKey === "native") {
        selected = { kind: "native", label: `Native (${CHAOS_SYMBOL})` };
      } else {
        const match = assets.find((a) => a.kind === "erc20" && a.address.toLowerCase() === assetKey.toLowerCase());
        selected = match || null;
      }

      if (!selected) return showToast("error", "Select an asset to send.");

      const feeData = await provider.getFeeData();
      const gasPrice = feeData.gasPrice ?? 0n;

      if (selected.kind === "native") {
        const value = ethers.parseEther(amtStr);
        const gas = await provider.estimateGas({ from: wallet.address, to, value });
        const feeWei = gas * gasPrice;

        setGasHint(
          `Est gas: ${gas.toString()} • gasPrice: ${ethers.formatUnits(gasPrice, "gwei")} gwei • fee: ${ethers.formatEther(
            feeWei
          )} ${CHAOS_SYMBOL}`
        );

        const plan: ChaosSendPlan = {
          kind: "native",
          to,
          valueWei: value,
          gasLimit: gas,
          gasPriceWei: gasPrice,
          feeWei,
        };

        setSendPlan(plan);
        setConfirmDetails(buildConfirmDetailsFromPlan(plan));
        setConfirmOpen(true);
        return;
      }

      // ERC-20
      const tokenForEst = new ethers.Contract(selected.address, ERC20_ABI, provider);

      // Never trust explorer metadata for the amount: read decimals and symbol from the
      // contract and refuse to send if they disagree with what the wallet is showing.
      let chainDecimals: number;
      let chainSymbol: string;
      try {
        const [d, sym] = await Promise.all([tokenForEst.decimals(), tokenForEst.symbol()]);
        chainDecimals = Number(d);
        chainSymbol = String(sym);
      } catch {
        return showToast("error", "Couldn't read this token's details from the chain. Try again.");
      }
      if (!Number.isInteger(chainDecimals) || chainDecimals < 0 || chainDecimals > 36) {
        return showToast("error", "This token reports invalid decimals. Send blocked.");
      }
      const symbolKnown = selected.symbol !== "TOKEN"; // "TOKEN" = explorer gave no symbol
      if (chainDecimals !== selected.decimals || (symbolKnown && chainSymbol !== selected.symbol)) {
        return showToast(
          "error",
          `Token details don't match the chain (shown: ${selected.symbol}, ${selected.decimals} decimals; ` +
            `contract: ${chainSymbol}, ${chainDecimals} decimals). Send blocked.`
        );
      }

      const amountUnits = ethers.parseUnits(amtStr, chainDecimals);

      const gas = await tokenForEst.transfer.estimateGas(to, amountUnits, { from: wallet.address });
      const feeWei = gas * gasPrice;

      setGasHint(
        `Est gas: ${gas.toString()} • gasPrice: ${ethers.formatUnits(gasPrice, "gwei")} gwei • fee: ${ethers.formatEther(
          feeWei
        )} ${CHAOS_SYMBOL}`
      );

      const plan: ChaosSendPlan = {
        kind: "erc20",
        tokenAddress: selected.address,
        tokenSymbol: chainSymbol,
        tokenDecimals: chainDecimals,
        to,
        amountUnits,
        gasLimit: gas,
        gasPriceWei: gasPrice,
        feeWei,
      };

      setSendPlan(plan);
      setConfirmDetails(buildConfirmDetailsFromPlan(plan));
      setConfirmOpen(true);
    } catch (e: any) {
      showToast("error", e?.shortMessage || e?.message || "Failed to prepare send");
    } finally {
      setLoading(false);
    }
  }

  async function confirmAndSend() {
    try {
      if (!wallet) return showToast("error", "No wallet found.");
      if (!sendPlan) return showToast("error", "Nothing to send.");
      if (!(await requireAuth(sendPlan.kind === "native" ? "Send CHAOS" : `Send ${sendPlan.tokenSymbol}`))) return;

      setLoading(true);

      if (sendPlan.kind === "native") {
        const tx = await wallet.sendTransaction({
          to: sendPlan.to,
          value: sendPlan.valueWei,
          gasLimit: sendPlan.gasLimit,
        });
        await tx.wait(1);
        setConfirmOpen(false);
        setSendAmt("");
        showToast("success", `Sent ✅ ${shortHash(tx.hash)}`, 2600);
      } else {
        const token = new ethers.Contract(sendPlan.tokenAddress, ERC20_ABI, wallet);
        const tx = await token.transfer(sendPlan.to, sendPlan.amountUnits, { gasLimit: sendPlan.gasLimit });
        await tx.wait(1);
        setConfirmOpen(false);
        setSendAmt("");
        showToast("success", `Sent ✅ ${shortHash(tx.hash)}`, 2600);
      }

      await refreshAll(wallet.address);
      await refreshTokensFromExplorer(wallet.address);
      await refreshNfts(wallet.address);
    } catch (e: any) {
      showToast("error", e?.shortMessage || e?.message || "Send failed");
    } finally {
      setLoading(false);
    }
  }

  function renderNftRow(item: any, idx: number) {
    const tokenName = item?.token?.name || item?.token_name || item?.metadata?.name || "NFT";
    const nftName = item?.metadata?.name || tokenName;
    const tokenId = safeStr(item?.token_id || item?.tokenID || item?.tokenId || item?.id || "");
    const collectionSymbol = safeStr(item?.token?.symbol || "");
    const tokenIcon = safeStr(item?.token?.icon_url || "");
    const rawImg =
      item?.image_url ||
      item?.media_url ||
      item?.metadata?.image ||
      item?.metadata?.image_url ||
      item?.image ||
      item?.imageUrl ||
      "";
    const img = ipfsToHttp(normalizeDataImage(rawImg));

    const openCollection = item?.token?.address_hash ? `${EXPLORER_BASE}/token/${item.token.address_hash}` : "";
    const openItem = item?.id ? `${EXPLORER_BASE}/nft/${item.id}` : "";

    return (
      <View key={`${safeStr(item?.id) || idx}`} style={styles.nftCard}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {tokenIcon ? (
              <Image
                source={{ uri: tokenIcon }}
                style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: "#0f0f1a" }}
              />
            ) : (
              <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: "#2a2a44" }} />
            )}

            <View style={{ flex: 1 }}>
              <Text style={styles.nftTitle} numberOfLines={1}>
                {safeStr(nftName) || "NFT"}
              </Text>
              <Text style={styles.nftSub} numberOfLines={1}>
                {collectionSymbol ? `${collectionSymbol} • ` : ""}
                {tokenId ? `ID: ${tokenId}` : ""}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
            {!!openItem && (
              <Pressable style={styles.btn} onPress={() => openUrlSafe(openItem)}>
                <Text style={styles.btnText}>Open</Text>
              </Pressable>
            )}
            {!!openCollection && (
              <Pressable style={styles.btn} onPress={() => openUrlSafe(openCollection)}>
                <Text style={styles.btnText}>Collection</Text>
              </Pressable>
            )}
          </View>
        </View>

        {img ? (
          <Image source={{ uri: img }} style={styles.nftImg} />
        ) : (
          <View style={styles.nftImgPlaceholder}>
            <Text style={styles.nftSub}>No image</Text>
          </View>
        )}
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <Text style={styles.title}>ChaosSnail</Text>
        <Text style={styles.sub}>CHAOS + Tokens + NFTs + Activity</Text>

        <View style={styles.card}>
          <Text style={styles.label}>EVM Address</Text>
          <Text style={styles.mono}>{evmAddress ? evmAddress : "—"}</Text>

          <View style={{ flexDirection: "row", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
            <Pressable style={styles.btn} onPress={copyAddress} disabled={!evmAddress}>
              <Text style={styles.btnText}>Copy</Text>
            </Pressable>

            <Pressable
              style={styles.btnPrimary}
              onPress={async () => {
                await refreshAll();
                await refreshTokensFromExplorer();
                await refreshNfts();
              }}
              disabled={!evmAddress || loading}
            >
              <Text style={styles.btnText}>{loading ? "…" : "Refresh"}</Text>
            </Pressable>
          </View>

          {!!evmAddress && (
            <View style={{ alignItems: "center", marginTop: 14 }}>
              <QRCode value={evmAddress} size={180} />
              <Text style={styles.sub2}>{shortAddr(evmAddress)}</Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Balances</Text>
          <Text style={styles.big}>{chaosBal === "—" ? "—" : `${chaosBal} ${CHAOS_SYMBOL}`}</Text>
          <Text style={[styles.sub2, { marginTop: 10 }]}>
            RPC: {CHAOS_RPC} • ChainId: {CHAOS_CHAIN_ID}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Send</Text>

          <Text style={styles.sub2}>Asset</Text>
          <View style={styles.pills}>
            <Pressable style={[styles.pill, assetKey === "native" && styles.pillActive]} onPress={() => setAssetKey("native")}>
              <Text style={styles.pillText}>{CHAOS_SYMBOL}</Text>
            </Pressable>

            {tokens.map((t) => (
              <Pressable
                key={t.address.toLowerCase()}
                style={[styles.pill, assetKey.toLowerCase() === t.address.toLowerCase() && styles.pillActive]}
                onPress={() => setAssetKey(t.address.toLowerCase())}
              >
                <Text style={styles.pillText}>
                  {t.symbol || "TOKEN"}
                  {tokenTrust(t) === "official" ? " ✓" : tokenTrust(t) === "lookalike" ? " ⚠" : ""}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
            <Text style={styles.sub2}>To (0x…)</Text>
            <Pressable style={styles.btn} onPress={() => setScanOpen(true)}>
              <Text style={styles.btnText}>Scan</Text>
            </Pressable>
          </View>

          <TextInput
            style={styles.input}
            value={sendTo}
            onChangeText={setSendTo}
            placeholder="0x..."
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={[styles.sub2, { marginTop: 10 }]}>Amount</Text>
          <TextInput style={styles.input} value={sendAmt} onChangeText={setSendAmt} keyboardType="numeric" placeholder="0.01" />

          {!!gasHint && <Text style={[styles.sub2, { marginTop: 10 }]}>{gasHint}</Text>}

          <View style={{ marginTop: 12 }}>
            <Pressable style={styles.btnPrimary} onPress={prepareSend} disabled={!wallet || loading}>
              <Text style={styles.btnText}>{loading ? "…" : "Review & Send"}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Import Custom Token (ERC-20)</Text>
          <TextInput
            style={styles.input}
            value={importAddr}
            onChangeText={setImportAddr}
            placeholder="0x…"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={{ flexDirection: "row", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
            <Pressable style={styles.btnPrimary} onPress={importToken} disabled={loading}>
              <Text style={styles.btnText}>{loading ? "…" : "Import"}</Text>
            </Pressable>

            <Pressable style={styles.btn} onPress={() => refreshTokensFromExplorer()} disabled={!evmAddress || loading}>
              <Text style={styles.btnText}>Sync from Explorer</Text>
            </Pressable>
          </View>

          {tokens.length > 0 && (
            <View style={{ marginTop: 12 }}>
              {tokens.map((t) => {
                const key = t.address.toLowerCase();
                const isExplorer = (t.source || "manual") === "explorer";
                return (
                  <View key={key} style={styles.tokenRow}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      {t.iconUrl ? (
                        <Image
                          source={{ uri: t.iconUrl }}
                          style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: "#0f0f1a" }}
                        />
                      ) : (
                        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: "#2a2a44" }} />
                      )}

                      <View style={{ flex: 1 }}>
                        <Text style={styles.tokenTitle}>
                          {t.symbol || "TOKEN"} • {shortAddr(t.address)} {isExplorer ? "• explorer" : ""}
                        </Text>
                        {tokenTrust(t) === "official" && <Text style={styles.trustOk}>✓ Official wXCL (XCL bridge)</Text>}
                        {tokenTrust(t) === "lookalike" && (
                          <Text style={styles.trustWarn}>⚠ Not the official wXCL. Check this contract before trusting it.</Text>
                        )}
                        <Text style={styles.sub2}>{tokenBals[key] ?? "—"}</Text>
                      </View>
                    </View>

                    <Pressable style={styles.btn} onPress={() => removeToken(t.address)}>
                      <Text style={styles.btnText}>Remove</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        <View style={styles.card}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.label}>NFTs (ERC-721/404/1155)</Text>
            <Pressable style={styles.btn} onPress={() => refreshNfts()} disabled={!evmAddress}>
              <Text style={styles.btnText}>Refresh</Text>
            </Pressable>
          </View>

          <Text style={styles.sub2}>Explorer: {EXPLORER_BASE}</Text>
          {!!nftStatus && <Text style={styles.warn}>{nftStatus}</Text>}

          {nfts.length > 0 ? (
            <View style={{ marginTop: 12 }}>{nfts.slice(0, 20).map(renderNftRow)}</View>
          ) : (
            !nftStatus && <Text style={styles.sub2}>—</Text>
          )}

          {nfts.length > 20 && <Text style={styles.sub2}>Showing first 20.</Text>}

          {nftNext && (
            <View style={{ marginTop: 10 }}>
              <Pressable style={styles.btnPrimary} onPress={loadMoreNfts}>
                <Text style={styles.btnText}>Load more</Text>
              </Pressable>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.label}>Activity</Text>
            <Pressable style={styles.btn} onPress={() => refreshActivity()} disabled={!evmAddress}>
              <Text style={styles.btnText}>Refresh</Text>
            </Pressable>
          </View>

          {!!activityStatus && <Text style={styles.sub2}>{activityStatus}</Text>}

          {activity.length > 0 ? (
            <View style={{ marginTop: 6 }}>
              {activity.slice(0, 20).map((tx) => {
                const fromMe = tx.from?.toLowerCase() === evmAddress.toLowerCase();
                const dir = fromMe ? "SENT" : "RECEIVED";
                const badgeStyle = fromMe ? styles.badgeSent : styles.badgeRecv;

                const url = `${EXPLORER_BASE}/tx/${tx.hash}`;

                return (
                  <View key={tx.hash} style={styles.txRow}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={[styles.badge, badgeStyle]}>
                          <Text style={styles.badgeText}>{dir}</Text>
                        </View>
                        <Text style={styles.txMono}>{shortHash(tx.hash)}</Text>
                      </View>

                      <Text style={styles.sub2}>
                        {tx.display}
                        {tx.status ? ` • ${tx.status}` : ""}
                      </Text>
                      {!!tx.timestamp && <Text style={styles.sub2}>{tx.timestamp}</Text>}
                    </View>

                    <Pressable style={styles.btn} onPress={() => openUrlSafe(url)}>
                      <Text style={styles.btnText}>Open</Text>
                    </Pressable>
                  </View>
                );
              })}

              {activityNext && (
                <View style={{ marginTop: 10 }}>
                  <Pressable style={styles.btnPrimary} onPress={loadMoreActivity}>
                    <Text style={styles.btnText}>Load more</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : (
            !activityStatus && <Text style={styles.sub2}>—</Text>
          )}
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>Copyright 2026 ProjectExcelsior. All rights reserved</Text>
        </View>
      </ScrollView>

      {/* Shared confirm modal */}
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
        title="Scan ChaosSnail Address"
        onClose={() => setScanOpen(false)}
        onScanned={(raw) => {
          const addr = parseScannedToEvmAddress(raw);
          setScanOpen(false);

          if (!addr) return;

          if (!isHexAddress(addr)) {
            return Alert.alert("Not an EVM address", `Scanned:\n${raw}`);
          }

          setSendTo(addr);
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
  trustOk: { marginTop: 2, color: "#7ee2a8", fontWeight: "700", fontSize: 12 },
  trustWarn: { marginTop: 2, color: "#ffcc66", fontWeight: "700", fontSize: 12 },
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
  mono: { marginTop: 6, color: "#c9c9d6" },

  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  pill: {
    backgroundColor: "#2a2a44",
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  pillActive: { backgroundColor: "#6b4eff" },
  pillText: { color: "white", fontWeight: "800" },

  tokenRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#24243a",
  },
  tokenTitle: { color: "white", fontWeight: "800" },

  nftCard: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#24243a",
  },
  nftTitle: { color: "white", fontWeight: "800" },
  nftSub: { color: "#c9c9d6", marginTop: 4 },
  nftImg: { width: 56, height: 56, borderRadius: 10, backgroundColor: "#0f0f1a" },
  nftImgPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: "#0f0f1a",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2a2a44",
  },

  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#24243a",
  },
  txMono: { color: "white", fontWeight: "800" },

  badge: { borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  badgeText: { color: "white", fontWeight: "900", fontSize: 12 },
  badgeSent: { backgroundColor: "#b84b4b" },
  badgeRecv: { backgroundColor: "#3a9a6a" },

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
