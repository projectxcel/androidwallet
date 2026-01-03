// app/lib/chaosWallet.ts
import "react-native-get-random-values";
import "process/browser";
import { Buffer } from "buffer";
(globalThis as any).Buffer = Buffer;

import * as SecureStore from "expo-secure-store";
import { mnemonicToSeedSync } from "@scure/bip39";
import { HDKey } from "@scure/bip32";
import { ethers } from "ethers";

const EVM_PATH = "m/44'/60'/0'/0/0";

export const CHAOS_RPC = "https://rpc.chaossnail.com";
export const CHAOS_CHAIN_ID = 13371337;
export const CHAOS_CHAIN_ID_HEX = "0x" + CHAOS_CHAIN_ID.toString(16);

export function makeChaosProvider() {
  return new ethers.JsonRpcProvider(CHAOS_RPC, {
    chainId: CHAOS_CHAIN_ID,
    name: "chaossnail",
  });
}

/**
 * Derives an EVM wallet from the SAME mnemonic you store under xcl_mnemonic.
 * Returns null if no mnemonic exists yet.
 */
export async function getChaosWallet(): Promise<ethers.Wallet | null> {
  const mnemonic = await SecureStore.getItemAsync("xcl_mnemonic");
  if (!mnemonic) return null;

  const seed = mnemonicToSeedSync(mnemonic);
  const root = HDKey.fromMasterSeed(seed);
  const child = root.derive(EVM_PATH);
  if (!child.privateKey) return null;

  const pkHex = "0x" + Buffer.from(child.privateKey).toString("hex");
  const provider = makeChaosProvider();
  return new ethers.Wallet(pkHex, provider);
}
