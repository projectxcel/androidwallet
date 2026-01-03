// app/(tabs)/_layout.tsx
import React from "react";
import { View, Text } from "react-native";
import { Tabs } from "expo-router";
import AuthGate from "../components/AuthGate";

function TabButton({
  emoji,
  label,
  focused,
}: {
  emoji: string;
  label: string;
  focused: boolean;
}) {
  return (
    <View style={{ alignItems: "center", justifyContent: "center" }}>
      {/* Bigger pill */}
      <View
        style={{
          minWidth: 74,
          height: 44,
          paddingHorizontal: 14,
          borderRadius: 999,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: focused ? "#6b4eff" : "#1b1b2d",
          borderWidth: 1,
          borderColor: focused ? "#6b4eff" : "#24243a",
        }}
      >
        <Text style={{ fontSize: 20 }}>{emoji}</Text>
      </View>

      {/* Label under */}
      <Text
        style={{
          marginTop: 6,
          fontSize: 12,
          fontWeight: "800",
          color: focused ? "#ffffff" : "#8c8ca3",
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export default function TabsLayout() {
  return (
    <AuthGate>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: "#0b0b12",
            borderTopColor: "#24243a",
            height: 92, // a bit taller to fit labels comfortably
            paddingTop: 10,
            paddingBottom: 14,
          },
          tabBarItemStyle: {
            paddingHorizontal: 8,
          },
          tabBarShowLabel: false, // we render our own label
        }}
      >
        {/* Hide the unwanted index tab if it exists under (tabs) */}
        <Tabs.Screen name="index" options={{ href: null }} />

        {/* Hide Expo Go's explore tab */}
        <Tabs.Screen name="explore" options={{ href: null }} />

        <Tabs.Screen
          name="xcl"
          options={{
            title: "XCL",
            tabBarIcon: ({ focused }) => <TabButton emoji="🦸" label="XCL" focused={focused} />,
          }}
        />

        <Tabs.Screen
          name="chaos"
          options={{
            title: "CHAOS",
            tabBarIcon: ({ focused }) => <TabButton emoji="🐌" label="CHAOS" focused={focused} />,
          }}
        />

        <Tabs.Screen
          name="browser"
          options={{
            title: "Browser",
            tabBarIcon: ({ focused }) => <TabButton emoji="🌐" label="Browser" focused={focused} />,
          }}
        />
      </Tabs>
    </AuthGate>
  );
}
