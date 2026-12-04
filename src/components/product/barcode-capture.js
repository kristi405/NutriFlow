import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, StyleSheet, View } from 'react-native';
import { ScanCamera, ScanHeader, useScanPermission } from '@/components/product/scan-camera';
import { codeFromScan } from '@/lib/barcode';

/**
 * Just reads a barcode with the camera and hands it back — no product
 * search. Used by the own-ingredient form to fill its "Barcode" field.
 * `onCode(code)` gets the code as the server expects it (UPC-E expanded);
 * the caller closes the modal.
 */
export function BarcodeCapture({ visible, onClose, onCode }) {
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible && <CaptureContent onClose={onClose} onCode={onCode} />}
    </Modal>;
}

function CaptureContent({ onClose, onCode }) {
  const { t } = useTranslation();
  const [permission, requestPermission] = useScanPermission();
  const [isTorchOn, setIsTorchOn] = useState(false);
  // onBarcodeScanned keeps firing while the code is in view.
  const isDoneRef = useRef(false);

  function handleScanned(result) {
    if (isDoneRef.current) return;
    isDoneRef.current = true;
    onCode(codeFromScan(result));
  }

  return <View style={styles.screen}>
      <ScanHeader title={t('scanner.title')} onClose={onClose} showTorch={Boolean(permission?.granted)} isTorchOn={isTorchOn} onToggleTorch={() => setIsTorchOn(current => !current)} />
      <ScanCamera permission={permission} requestPermission={requestPermission} isActive isTorchOn={isTorchOn} onScanned={handleScanned} />
    </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' }
});
