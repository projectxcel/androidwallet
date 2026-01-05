📱 XCL Wallet (Android)

XCL Wallet is a non-custodial mobile wallet for the Project XCL blockchain and the ChaosSnail ecosystem.

It allows users to securely create or import a wallet, view balances, interact with supported dApps, and manage cryptographic keys locally on their device.

This repository provides the Android APK build for testing and community use.

🚀 Features
🔐 Secure PIN + Biometric Lock

Device-level security using a PIN

Optional biometric authentication (Face ID / Fingerprint, if supported)

🧠 Non-Custodial Wallet

12-word recovery phrase stored securely on-device

Private keys never leave the device

No cloud storage, no custodial services

🪙 XCL Wallet Support

Native XCL address derivation (Bech32)

Balance display

QR code support for receiving funds

🐌 ChaosSnail / EVM Compatibility

Optional EVM address derivation for the ChaosSnail chain

Designed to support ChaosSnail ecosystem interactions

🌐 Built-in Web3 Browser

dApp interaction via injected Web3 provider

Designed for trusted, compatible dApps

📷 QR Code Scanning

Scan addresses and transactions quickly and securely

🧩 Built with Expo + React Native

Expo SDK 54

Expo Router navigation

EAS Build system

📦 Download (Android APK)
🔽 Latest Release (Recommended)

Download the latest Android APK from GitHub Releases:

👉 GitHub Release – APK Download

[https://github.com/<your-org-or-username>/<repo-name>/releases](https://github.com/projectxcel/androidwallet/releases/tag/v1.0.0-beta)


⚠️ Important

This app is not distributed through the Google Play Store

Android will warn you about installing apps from unknown sources — this is expected

📲 How to Install a Custom APK (Android)

Download the APK

Open one of the links above on your Android device

Download the .apk file

Allow Unknown Apps

When prompted, allow your browser or file manager to install unknown apps

Or enable manually:

Settings → Security → Install unknown apps


Install

Tap the downloaded APK

Confirm installation

Launch XCL Wallet

Find XCL Wallet on your home screen

Open the app

🧭 First-Time Setup

On first launch:

1️⃣ Set a PIN

Required to access the wallet

Biometrics will be offered if available on your device

2️⃣ Create or Import a Wallet

Create a new 12-word recovery phrase
OR

Import an existing 12-word recovery phrase

3️⃣ Back Up Your Recovery Phrase

This phrase is the only way to recover your wallet

Anyone with this phrase can access your funds

Store it offline and securely

🔐 Security Model

🔑 Recovery phrase stored using Expo SecureStore

🔒 PIN hashed with a per-device salt

🧬 Biometric authentication uses OS-level APIs

❌ No cloud storage

❌ No telemetry or analytics

❌ No private keys ever leave the device

⚠️ Important Notes

Experimental / community release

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

Wallet reset requires re-importing the recovery phrase

🧑‍💻 Development & Source

This APK was built from the official XCL Wallet source using Expo EAS.

To build locally:

npm install
npx expo prebuild
eas build -p android

📣 Community & Support

Project XCL: https://projectxcl.com

XCL Explorer: https://explorer.projectxcl.com

ChaosSnail Explorer: https://explorer.chaossnail.com

🧠 Disclaimer

This software is provided “as is”, without warranty of any kind.
The authors are not responsible for loss of funds, key compromise, or device issues.


<img width="260" alt="Screenshot_1767627110" src="https://github.com/user-attachments/assets/14a8288d-fd6a-45d9-889f-cdd3438c3753" />

<img width="260" alt="Screenshot_1767627177" src="https://github.com/user-attachments/assets/73bd4a6e-6556-4604-b115-31db147daedc" />

<img width="260" alt="Screenshot_1767627193" src="https://github.com/user-attachments/assets/4024bc67-876f-446a-8b01-139ceeaf1106" />

<img width="260" alt="Screenshot_1767627203" src="https://github.com/user-attachments/assets/7334d989-4305-4fcc-8d94-ad5e070fcc40" />





