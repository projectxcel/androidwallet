// app/_layout.tsx
import React from "react";
import { Slot } from "expo-router";
import AuthGate from "./components/AuthGate";

export default function RootLayout() {
  return (
    <AuthGate>
      <Slot />
    </AuthGate>
  );
}
