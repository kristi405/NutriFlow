import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemedText } from '@/components/themed-text';
import { SymbolView } from '@/components/ui/symbol-view';
import { Spacing } from '@/constants/theme';
import { PRODUCT_BARCODE_TYPES } from '@/lib/barcode';

const SCAN_FRAME_WIDTH = 280;
const SCAN_FRAME_HEIGHT = 170;

/** Camera permission, asked for automatically the first time. */
export function useScanPermission() {
  const [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) requestPermission();
  }, [permission, requestPermission]);
  return [permission, requestPermission];
}

/**
 * Barcode camera with a viewfinder frame, or — without camera access — an
 * explanation and a button to allow it / open the settings. Fills its parent
 * (meant for a black background). `onScanned({ type, data })` is called only
 * while `isActive`; it fires many times a second, the caller dedupes.
 */
export function ScanCamera({ permission, requestPermission, isActive, isTorchOn, onScanned }) {
  const { t } = useTranslation();
  if (!permission) return <View style={styles.fill} />;
  if (!permission.granted) {
    return <View style={[styles.fill, styles.centered]}>
        <SymbolView name={{ ios: 'camera.fill', android: 'no_photography', web: 'no_photography' }} size={36} tintColor="#ffffff" />
        <ThemedText type="headline" color="#ffffff" style={styles.centerText}>{t('scanner.permissionTitle')}</ThemedText>
        <ThemedText type="small" color="#ffffffcc" style={styles.centerText}>{t('scanner.permissionMessage')}</ThemedText>
        <Pressable onPress={permission.canAskAgain ? requestPermission : () => Linking.openSettings()} style={styles.lightButton}>
          <ThemedText type="smallBold" color="#000000">{permission.canAskAgain ? t('scanner.allowCamera') : t('scanner.openSettings')}</ThemedText>
        </Pressable>
      </View>;
  }
  return <View style={styles.fill}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" enableTorch={isTorchOn} barcodeScannerSettings={{ barcodeTypes: PRODUCT_BARCODE_TYPES }} onBarcodeScanned={isActive ? onScanned : undefined} />
      <View style={[StyleSheet.absoluteFill, styles.centered]} pointerEvents="none">
        <View style={styles.frame} />
        <ThemedText type="small" color="#ffffff" style={[styles.centerText, styles.hint]}>{t('scanner.hint')}</ThemedText>
      </View>
    </View>;
}

/** Close button, title and (with camera access) the flashlight toggle, over the camera. */
export function ScanHeader({ title, onClose, showTorch, isTorchOn, onToggleTorch, color = '#ffffff', overlay = true }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return <View style={[styles.header, { paddingTop: insets.top + Spacing.two }, overlay && styles.headerOverlay]}>
      <Pressable onPress={onClose} hitSlop={10} style={[styles.roundButton, overlay && styles.roundButtonDark]} accessibilityLabel={t('common.close')}>
        <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} weight="semibold" tintColor={color} />
      </Pressable>
      <ThemedText type="smallBold" color={color} style={styles.headerTitle}>{title}</ThemedText>
      {showTorch ? <Pressable onPress={onToggleTorch} hitSlop={10} style={[styles.roundButton, styles.roundButtonDark, isTorchOn && styles.torchOn]} accessibilityLabel={t('scanner.torch')}>
          <SymbolView name={isTorchOn ? { ios: 'flashlight.on.fill', android: 'flashlight_on', web: 'flashlight_on' } : { ios: 'flashlight.off.fill', android: 'flashlight_off', web: 'flashlight_off' }} size={18} tintColor={isTorchOn ? '#000000' : '#ffffff'} />
        </Pressable> : <View style={styles.roundButton} />}
    </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, padding: Spacing.five },
  centered: { alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  centerText: { textAlign: 'center' },
  frame: { width: SCAN_FRAME_WIDTH, height: SCAN_FRAME_HEIGHT, borderRadius: 20, borderWidth: 3, borderColor: '#ffffff', backgroundColor: 'transparent' },
  hint: { maxWidth: SCAN_FRAME_WIDTH, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  lightButton: { backgroundColor: '#ffffff', borderRadius: 14, paddingHorizontal: Spacing.five, paddingVertical: Spacing.three },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.four, paddingBottom: Spacing.two, gap: Spacing.three },
  headerOverlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2 },
  headerTitle: { flex: 1, textAlign: 'center' },
  roundButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  roundButtonDark: { backgroundColor: 'rgba(0,0,0,0.45)' },
  torchOn: { backgroundColor: '#FFD54F' }
});
