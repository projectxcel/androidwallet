# XCL Wallet (Android)

XCL Wallet is a non-custodial mobile wallet for Project XCL and its EVM Layer 2, ChaosSnail.
Your recovery phrase and keys are created and stored on your phone. They never leave it.

This repository holds the full source code of the app, so anyone can check what it does.

## Download

Get the latest Android APK from [Releases](https://github.com/projectxcel/androidwallet/releases).
The app is not on Google Play yet, so Android will ask you to allow installing apps from your browser or file manager.

An iPhone version is planned.

## Features

- **XCL wallet:** a native bech32 (`xcl1…`) address, balance, activity, and sending with a fee you choose.
- **ChaosSnail:** an EVM address for the L2, CHAOS and token balances, and a built-in browser for dApps.
- **Security:** a PIN plus optional fingerprint or face unlock. The 12-word recovery phrase is kept in the phone's secure storage.
- **Safety tools:** links to the official faucet, pool, tip bot and transparency pages, and an address checker that tells you whether an address belongs to an official XCL wallet.
- **QR codes:** scan addresses or show your own.

## How it works

| What | Where |
|---|---|
| Keys | Created on the device (BIP39 / BIP32). XCL uses path `m/84'/2'/0'/0/0`. |
| XCL balance, coins to spend, broadcast | `https://bridgecall.projectxcl.com/v1/...` |
| XCL activity | `https://explorer.projectxcl.com/ext/getaddress/...` |
| ChaosSnail | `https://rpc.chaossnail.com` and `https://explorer.chaossnail.com` |
| Address checker | `https://pay.projectxcl.com/api/verify/...` |

Transactions are built and signed on the phone. Only the signed transaction is sent to the server.
There is no analytics, tracking or cloud backup.

## Build from source

```bash
npm install
npx expo start            # development
eas build -p android --profile preview      # APK
eas build -p android --profile production   # Play Store bundle
```

Requirements: Node 20+, an [Expo](https://expo.dev) account for EAS builds.

## Stay safe

- Back up your 12-word recovery phrase on paper. Anyone with it can take your funds.
- No one from XCL will ever message you first or ask for your recovery phrase.
- Official accounts: Telegram group [t.me/projectxcl](https://t.me/projectxcl), team [@Projectxcldev](https://t.me/Projectxcldev), tip bot [@XCLTIPBOT](https://t.me/XCLTIPBOT), X [@ProjectXCL](https://x.com/ProjectXCL). The official sites are projectxcl.com and its subdomains.
- This is community software that has not been audited. Keep amounts small.

## Links

- Project XCL: https://projectxcl.com
- Telegram: https://t.me/projectxcl
- X: https://x.com/ProjectXCL
- XCL Explorer: https://explorer.projectxcl.com
- ChaosSnail Explorer: https://explorer.chaossnail.com
- Transparency and bounties: https://community.projectxcl.com

Provided as is, without warranty of any kind.
