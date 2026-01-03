// app/components/ConfirmTxModal.tsx
import React, { useMemo } from "react";
import { Modal, View, Text, Pressable, StyleSheet } from "react-native";

export type TxDetail =
  | { label: string; value?: string | number | null }
  | string;

type Props = {
  visible: boolean;
  title?: string;

  /**
   * Can be:
   *  - Array of {label,value}
   *  - Array of strings
   *  - Object like { to: "...", amount: "...", fee: "..." }
   *  - undefined (safe)
   */
  details?: TxDetail[] | Record<string, any>;

  confirmText?: string;
  cancelText?: string;

  onConfirm: () => void;
  onCancel: () => void;

  // Optional: disable confirm button while sending
  confirmDisabled?: boolean;
};

function toPrettyLabel(key: string) {
  // "feeSats" -> "Fee sats"
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export default function ConfirmTxModal({
  visible,
  title = "Confirm Transaction",
  details,
  confirmText = "Yes, send it",
  cancelText = "Cancel",
  onConfirm,
  onCancel,
  confirmDisabled = false,
}: Props) {
  const rows = useMemo(() => {
    // Normalize details into a safe array of rows
    if (!details) return [];

    // If parent passed an array
    if (Array.isArray(details)) {
      return details.filter(Boolean).map((d) => {
        if (typeof d === "string") return { label: d, value: "" };
        return { label: d.label ?? "Detail", value: d.value ?? "" };
      });
    }

    // If parent passed an object
    if (typeof details === "object") {
      return Object.entries(details).map(([k, v]) => ({
        label: toPrettyLabel(k),
        value: v ?? "",
      }));
    }

    return [];
  }, [details]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>

          <View style={styles.box}>
            {Array.isArray(rows) && rows.length > 0 ? (
              rows.map((r, idx) => (
                <View key={`${idx}-${r.label}`} style={styles.row}>
                  <Text style={styles.label}>{r.label}</Text>
                  {r.value !== "" && r.value !== undefined && r.value !== null ? (
                    <Text style={styles.value} numberOfLines={2}>
                      {String(r.value)}
                    </Text>
                  ) : null}
                </View>
              ))
            ) : (
              <Text style={styles.empty}>No details available.</Text>
            )}
          </View>

          <View style={styles.actions}>
            <Pressable style={styles.btn} onPress={onCancel}>
              <Text style={styles.btnText}>{cancelText}</Text>
            </Pressable>

            <Pressable
              style={[styles.btnPrimary, confirmDisabled && styles.btnDisabled]}
              onPress={onConfirm}
              disabled={confirmDisabled}
            >
              <Text style={styles.btnText}>{confirmText}</Text>
            </Pressable>
          </View>

          <Text style={styles.hint}>
            Tip: double-check the address. Once it’s on-chain, it’s gone.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 520,
    backgroundColor: "#151525",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#24243a",
    padding: 14,
  },
  title: { color: "white", fontSize: 18, fontWeight: "800" },
  box: {
    marginTop: 12,
    backgroundColor: "#0f0f1a",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2a2a44",
    padding: 12,
  },
  row: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#24243a" },
  label: { color: "#c9c9d6", fontWeight: "700" },
  value: { color: "white", marginTop: 4 },
  empty: { color: "#c9c9d6" },
  actions: { flexDirection: "row", gap: 10, marginTop: 12 },
  btn: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#2a2a44", borderRadius: 10 },
  btnPrimary: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "#6b4eff",
    borderRadius: 10,
  },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: "white", fontWeight: "800" },
  hint: { marginTop: 10, color: "#8c8ca3" },
});
