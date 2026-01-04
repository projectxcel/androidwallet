# XCL Wallet (Android)

**XCL Wallet** is a secure, non-custodial mobile wallet for **Project XCL** and the **ChaosSnail sidechain**.  
It allows users to create or import a wallet, manage addresses, view balances, sign transactions, and interact with ChaosSnail-enabled web apps — all while keeping private keys fully on-device.

This repository hosts the **Android APK build** of the app.

---

## 🚀 Features

### 🔐 Security First
- **Non-custodial**: Private keys and recovery phrases never leave your device
- **PIN protection** (required on first launch)
- **Biometric unlock** (Face ID / Fingerprint when available)
- Secure storage using **Android Keystore** via `expo-secure-store`
- Automatic lock when the app is backgrounded or closed

### 👛 Wallet Capabilities
- Create a **new 12-word recovery phrase**
- Import an existing **12-word recovery phrase**
- Deterministic key derivation (BIP standards)
- Native **XCL (bech32)** address support
- Optional **EVM-compatible address** (ChaosSnail)

### 🔗 ChaosSnail Integration
- Built-in **dApp browser**
- Injected `window.ethereum` provider (ChaosSnail compatible)
- Sign messages and transactions from supported websites
- User confirmation required for:
  - Wallet connections
  - Message signing
  - Transaction sending

### 📱 Mobile UX
- Dark-mode-first design
- QR code support for receiving funds
- Clipboard copy helpers
- Designed for real-world daily use

---

## 📦 Android APK Installation

1. Download the APK from this repository
2. On your Android device:
   - Enable **Install unknown apps**
   - Open the APK
   - Follow the installation prompts
3. Launch **XCL Wallet**
4. Set a PIN
5. Create or import your wallet

> ⚠️ **Important:**  
> Back up your 12-word recovery phrase immediately.  
> If you lose it, your funds **cannot be recovered**.

---

## 🧠 How Wallet Security Works

- Your recovery phrase is generated **locally**
- Keys are derived on-device using standard cryptography
- The recovery phrase is stored **encrypted** using the OS secure storage
- PINs are never stored directly — only a **salted hash**
- Biometrics are handled entirely by the operating system

This app uses **standard, exempt encryption** as defined by Apple and Android platform guidelines.

---

## 🌐 Supported Networks

| Network | Type | Status |
|------|------|------|
| Project XCL | UTXO-based | ✅ Supported |
| ChaosSnail | EVM-compatible sidechain | ✅ Supported |

---

## 🛠️ Tech Stack

- **React Native** (Expo)
- **Expo Router**
- **TypeScript**
- `expo-secure-store`
- `expo-local-authentication`
- `@scure/bip39`
- `@noble/secp256k1`
- `ethers.js`

---

## 🧪 Build Information

- Platform: **Android**
- Build System: **Expo EAS**
- Build Type: **APK**
- Minimum Android version: as defined by Expo SDK

---

## ⚠️ Disclaimer

This software is provided **as-is**, without warranty of any kind.

- You are solely responsible for backing up your recovery phrase
- The developers are not responsible for lost funds
- Always verify transaction details before signing

Use at your own risk.

---

## 🧭 Roadmap (High Level)

- iOS TestFlight release
- Transaction history
- NFT viewing (ChaosSnail)
- Optional wallet naming
- Advanced network settings

---

## 📫 Project Links

- **Project XCL:** https://projectxcl.com
- **Explorer:** https://explorer.projectxcl.com
- **ChaosSnail:** https://chaossnail.com

---

## 🐌 About ChaosSnail

ChaosSnail is a sidechain ecosystem designed to bring modern smart-contract functionality to the XCL universe — fast, flexible, and community-driven.

Slow. Chaotic. Unstoppable.

---

## 🧡 Final Note

If you’re reading this, you’re early.

Thanks for helping bring **XCL + ChaosSnail** fully to life.
