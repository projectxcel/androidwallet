// app/components/RecoveryPhraseModal.tsx
// Shows the 12 words as a numbered grid. Screenshots and screen recording are
// blocked while it is open.
import React from "react";
import { Modal, View, Text, Pressable, StyleSheet, ScrollView } from "react-native";
import { usePreventScreenCapture } from "expo-screen-capture";

function Blocker() {
  usePreventScreenCapture("recovery-phrase");
  return null;
}

export default function RecoveryPhraseModal({ phrase, onClose }: { phrase: string | null; onClose: () => void }) {
  const words = (phrase || "").trim().split(/\s+/).filter(Boolean);
  return (
    <Modal visible={!!phrase} animationType="slide" onRequestClose={onClose}>
      {!!phrase && <Blocker />}
      <ScrollView style={s.root} contentContainerStyle={{ padding: 20, paddingTop: 48 }}>
        <Text style={s.title}>Your recovery phrase</Text>
        <Text style={s.warn}>
          Write these 12 words on paper, in order, and keep them somewhere safe. Anyone with them can take your XCL,
          wXCL and CHAOS. Never type them into a website or share them with anyone, including “support”.
        </Text>
        <View style={s.grid}>
          {words.map((w, i) => (
            <View key={i} style={s.cell}>
              <Text style={s.num}>{i + 1}</Text>
              <Text style={s.word}>{w}</Text>
            </View>
          ))}
        </View>
        <Pressable style={s.btnPrimary} onPress={onClose}>
          <Text style={s.btnText}>I’ve written it down</Text>
        </Pressable>
      </ScrollView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0b0b12" },
  title: { color: "white", fontSize: 24, fontWeight: "900" },
  warn: { color: "#ffcc66", marginTop: 10, lineHeight: 20 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
  cell: { width: "47%", flexDirection: "row", alignItems: "center", backgroundColor: "#151525", borderRadius: 10, padding: 12, borderWidth: 1, borderColor: "#24243a" },
  num: { color: "#7c7c96", width: 26, fontWeight: "800" },
  word: { color: "white", fontSize: 17, fontWeight: "800" },
  btnPrimary: { marginTop: 24, paddingVertical: 14, backgroundColor: "#6b4eff", borderRadius: 12, alignItems: "center" },
  btnText: { color: "white", fontWeight: "900", fontSize: 16 },
});
