// app/components/ScanQrModal.tsx
import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  View,
  Text,
  Pressable,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from "react-native";
import { CameraView, useCameraPermissions, BarcodeScanningResult } from "expo-camera";

type Props = {
  visible: boolean;
  onClose: () => void;
  onScanned: (value: string) => void;
  title?: string;
  hint?: string;
};

export default function ScanQrModal({
  visible,
  onClose,
  onScanned,
  title = "Scan QR Code",
  hint = "Point your camera at a QR code.",
}: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scannedOnce, setScannedOnce] = useState(false);
  const lastValueRef = useRef<string>("");

  useEffect(() => {
    if (!visible) {
      setScannedOnce(false);
      lastValueRef.current = "";
      return;
    }

    // Ask for permission when modal opens
    (async () => {
      if (!permission?.granted) {
        const res = await requestPermission();
        if (!res.granted) {
          Alert.alert("Camera permission required", "Enable camera access to scan QR codes.");
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  function handleBarcodeScanned(result: BarcodeScanningResult) {
    // Prevent duplicates / rapid fires
    const value = (result?.data || "").trim();
    if (!value) return;

    if (scannedOnce) return;
    if (lastValueRef.current === value) return;

    lastValueRef.current = value;
    setScannedOnce(true);

    // Send value back up
    onScanned(value);

    // Close modal after scan
    onClose();
  }

  const granted = !!permission?.granted;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>{title}</Text>
            <Pressable style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          <Text style={styles.hint}>{hint}</Text>

          <View style={styles.cameraWrap}>
            {!granted ? (
              <View style={styles.permissionBox}>
                <ActivityIndicator />
                <Text style={styles.permissionText}>
                  {permission?.status === "denied"
                    ? "Camera permission denied. Enable it in settings."
                    : "Requesting camera permission…"}
                </Text>
                <Pressable style={styles.primaryBtn} onPress={requestPermission}>
                  <Text style={styles.primaryBtnText}>Grant Permission</Text>
                </Pressable>
              </View>
            ) : (
              <CameraView
                style={styles.camera}
                onBarcodeScanned={handleBarcodeScanned}
                barcodeScannerSettings={{
                  barcodeTypes: ["qr"], // QR only
                }}
              />
            )}
          </View>

          <View style={styles.footerRow}>
            <Pressable style={styles.btn} onPress={onClose}>
              <Text style={styles.btnText}>Cancel</Text>
            </Pressable>

            <Text style={styles.smallNote}>
              {scannedOnce ? "Scanned ✓" : "Waiting for scan…"}
            </Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    padding: 16,
    justifyContent: "center",
  },
  sheet: {
    backgroundColor: "#151525",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#24243a",
    padding: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { color: "white", fontSize: 18, fontWeight: "900" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#2a2a44",
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: { color: "white", fontSize: 16, fontWeight: "800" },
  hint: { marginTop: 8, color: "#c9c9d6" },

  cameraWrap: {
    marginTop: 12,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#0f0f1a",
    borderWidth: 1,
    borderColor: "#2a2a44",
    height: 320,
  },
  camera: { flex: 1 },

  permissionBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 16,
  },
  permissionText: { color: "#c9c9d6", textAlign: "center" },
  primaryBtn: {
    marginTop: 6,
    backgroundColor: "#6b4eff",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  primaryBtnText: { color: "white", fontWeight: "800" },

  footerRow: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  btn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "#2a2a44",
    borderRadius: 10,
  },
  btnText: { color: "white", fontWeight: "800" },
  smallNote: { color: "#8c8ca3" },
});
