📱 XCL Wallet (Android)

XCL Wallet is a non-custodial mobile wallet for the Project XCL blockchain and the ChaosSnail ecosystem.
It allows users to securely create or import a wallet, view balances, interact with supported dApps, and manage keys locally on their device.

This repository provides the Android APK build for testing and community use.

🚀 Features

🔐 Secure PIN + Biometric Lock

Device-level security using PIN and optional biometrics

🧠 Non-Custodial Wallet

Recovery phrase (12 words) stored securely on-device

Keys never leave the device

🪙 XCL Wallet Support

Native XCL address derivation (Bech32)

Balance display and QR receive support

🐌 ChaosSnail / EVM Compatibility

Optional EVM address derivation for ChaosSnail chain

🌐 Built-in Web3 Browser

dApp interaction via injected provider

📷 QR Code Scanning

Easily scan addresses and transactions

🧩 Expo + React Native

Built using Expo SDK 54 and Expo Router

📦 Download (Android APK)
🔽 Latest Build

Download the latest Android APK from Expo:

👉 APK Download Link:
https://expo.dev/accounts/projectxcldev/projects/xcl-wallet/builds/f445ea5c-9194-4956-8c8a-ae6878db86b1

⚠️ This APK is not distributed through the Google Play Store.
Android will warn you about installing apps from unknown sources — this is expected.

📲 How to Install a Custom APK (Android)

Download the APK

Open the link above on your Android device

Download the .apk file

Allow Unknown Apps

When prompted, allow your browser (Chrome / Files) to install unknown apps

Or manually enable it:

Settings → Security → Install unknown apps

Install

Tap the downloaded APK

Confirm installation

Launch XCL Wallet

Look for XCL Wallet on your home screen

Open the app

🧭 First-Time Setup

On first launch:

Set a PIN

Required for wallet access

Biometrics will be offered if available

Create or Import a Wallet

Create a new 12-word recovery phrase
OR

Import an existing 12-word phrase

Back Up Your Recovery Phrase

This is the only way to recover your wallet

Anyone with this phrase can access your funds

🔐 Security Model

🔑 Recovery phrase stored using Expo SecureStore

🔒 PIN is hashed with a per-device salt

🧬 Biometric authentication uses OS-level APIs

❌ No cloud storage

❌ No telemetry or analytics

❌ No private keys ever leave the device

⚠️ Important Notes

This app is experimental / community-release

Not audited

Use at your own risk

Recommended for testing and small balances only

Always back up your recovery phrase offline

🛠️ Build Information

Framework: Expo + React Native

Expo SDK: 54

Build System: EAS Build

Platform: Android (APK)

Package Name: com.projectxcl.wallet

🧪 Known Limitations

No Google Play auto-updates (manual APK updates required)

iOS build distributed separately (TestFlight)

Some advanced dApp permissions are intentionally restricted

Wallet reset requires re-importing recovery phrase

🧑‍💻 Development & Source

This APK was built from the official XCL Wallet source using Expo EAS.

If you are a developer and want to build it yourself:

npm install
npx expo prebuild
eas build -p android

📣 Community & Support

Project XCL: https://projectxcl.com

Explorer: https://explorer.projectxcl.com

ChaosSnail Explorer: https://explorer.chaossnail.com

🧠 Disclaimer

This software is provided “as is”, without warranty of any kind.
The authors are not responsible for loss of funds or device issues.
