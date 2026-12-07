// app/_layout.tsx
import React from "react";
import { Slot } from "expo-router";
import AuthGate from "./components/AuthGate";
import ReauthProvider from "./components/ReauthProvider";

export default function RootLayout() {
  return (
    <AuthGate>
      <ReauthProvider>
        <Slot />
      </ReauthProvider>
    </AuthGate>
  );
}
