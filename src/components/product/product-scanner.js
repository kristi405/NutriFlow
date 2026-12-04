import { observer } from 'mobx-react-lite';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import IngredientForm from '@/components/ingredient/ingredient-form';
import { ProductCard } from '@/components/product/product-card';
import { ScanCamera, ScanHeader, useScanPermission } from '@/components/product/scan-camera';
import { ThemedText } from '@/components/themed-text';
import { RecipeImage } from '@/components/ui/recipe-image';
import { SymbolView } from '@/components/ui/symbol-view';
import { Spacing } from '@/constants/theme';
import { getIngredientById } from '@/data/catalog';
import { useTheme } from '@/hooks/use-theme';
import { cleanTypedBarcode, codeFromScan, isPlausibleBarcode } from '@/lib/barcode';
import { toThumbUrl, toFileUrl } from '@/lib/api';
import { isRateLimitedError, rateLimitMessage } from '@/lib/apiErrors';
import { findProductByBarcode, isInvalidBarcodeError, isProductNotFoundError, refreshProduct, rememberProduct } from '@/lib/products';
import { productsStore } from '@/store/productsStore';

// The same unreadable code keeps firing while it's in view — say it once.
const INVALID_CODE_QUIET_MS = 3000;
const RECENT_SHOWN = 8;

/**
 * Barcode scanner → product card, as one full-screen modal (it opens on top
 * of other modals — the food log's "add snack" sheet, the recipe editor's
 * ingredient picker — which a pushed screen could not).
 *
 * Steps: camera (or typing the code) → search → product card with the
 * caller's action; not found → offer to create an own product with this
 * barcode (the own-ingredient form) → its card.
 *
 * `onConfirm({ ingredient, quantity, unit, profile })` — the product and the
 * amount picked on its card; the caller closes the scanner.
 */
function ProductScanner({ visible, onClose, actionLabel, onConfirm }) {
  // The content mounts only while visible, so every opening starts fresh on the camera.
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible && <ScannerContent onClose={onClose} actionLabel={actionLabel} onConfirm={onConfirm} />}
    </Modal>;
}

const ScannerContent = observer(function ScannerContent({ onClose, actionLabel, onConfirm }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useScanPermission();
  // camera | manual | loading | error | notFound | create | card | edit
  const [step, setStep] = useState('camera');
  const [code, setCode] = useState('');
  const [typedCode, setTypedCode] = useState('');
  const [productId, setProductId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  // onBarcodeScanned fires many times a second — only the first code counts
  // until the scanner is back on the camera step.
  const isBusyRef = useRef(false);
  const lastInvalidRef = useRef({ code: null, at: 0 });

  const product = productId ? getIngredientById(productId) : undefined;
  const recent = productsStore.recent.slice(0, RECENT_SHOWN);

  // The first scan of a new product can take seconds (the server asks Open Food Facts).
  useEffect(() => {
    if (step !== 'loading') return undefined;
    const timer = setTimeout(() => setIsSlow(true), 1500);
    return () => clearTimeout(timer);
  }, [step]);

  function backToCamera(message = null) {
    setNotice(message);
    setProductId(null);
    setStep('camera');
    isBusyRef.current = false;
  }

  async function lookUp(value) {
    isBusyRef.current = true;
    setCode(value);
    setNotice(null);
    setIsTorchOn(false);
    setIsSlow(false);
    setStep('loading');
    try {
      const raw = await findProductByBarcode(value);
      setProductId(raw.id);
      setStep('card');
    } catch (error) {
      if (isRateLimitedError(error)) {
        backToCamera(rateLimitMessage(error, t));
      } else if (isInvalidBarcodeError(error)) {
        lastInvalidRef.current = { code: value, at: Date.now() };
        backToCamera(t('scanner.invalid'));
      } else if (isProductNotFoundError(error)) {
        setStep('notFound');
      } else {
        setStep('error');
      }
    }
  }

  function handleScanned(result) {
    if (isBusyRef.current) return;
    const value = codeFromScan(result);
    const lastInvalid = lastInvalidRef.current;
    if (value === lastInvalid.code && Date.now() - lastInvalid.at < INVALID_CODE_QUIET_MS) return;
    lookUp(value);
  }

  function handleManualSubmit() {
    const value = cleanTypedBarcode(typedCode);
    if (!isPlausibleBarcode(value)) {
      setNotice(t('scanner.invalidTyped'));
      return;
    }
    lookUp(value);
  }

  async function openRecent(id) {
    isBusyRef.current = true;
    setProductId(id);
    setStep('card');
    const fresh = await refreshProduct(id);
    if (!fresh) backToCamera(t('scanner.productRemoved'));
  }

  function handleCreated(raw) {
    rememberProduct(raw);
    setProductId(raw.id);
    setStep('card');
  }

  function handleEdited(raw) {
    setProductId(raw.id);
    setStep('card');
  }

  function renderCamera() {
    return <ScanCamera permission={permission} requestPermission={requestPermission} isActive={step === 'camera'} isTorchOn={isTorchOn} onScanned={handleScanned} />;
  }

  function renderBody() {
    if (step === 'loading') {
      return <View style={[styles.panel, styles.centered]}>
          <ActivityIndicator size="large" color={theme.accent} />
          <ThemedText type="smallBold" color={theme.text}>{t('scanner.searching')}</ThemedText>
          <ThemedText type="caption" color={theme.textSecondary}>{code}</ThemedText>
          {isSlow && <ThemedText type="caption" color={theme.textSecondary} style={styles.centerText}>{t('scanner.searchingSlow')}</ThemedText>}
        </View>;
    }
    if (step === 'error') {
      return <View style={[styles.panel, styles.centered]}>
          <SymbolView name={{ ios: 'wifi.slash', android: 'wifi_off', web: 'wifi_off' }} size={36} tintColor={theme.textSecondary} />
          <ThemedText type="headline" color={theme.text}>{t('scanner.offline')}</ThemedText>
          <ThemedText type="small" color={theme.textSecondary} style={styles.centerText}>{t('scanner.offlineHint')}</ThemedText>
          <Pressable onPress={() => lookUp(code)} style={styles.primaryButton}>
            <ThemedText type="smallBold" color="#ffffff">{t('scanner.retry')}</ThemedText>
          </Pressable>
          <Pressable onPress={() => backToCamera()} hitSlop={8}>
            <ThemedText type="smallBold" color={theme.accent}>{t('scanner.backToCamera')}</ThemedText>
          </Pressable>
        </View>;
    }
    if (step === 'notFound') {
      return <View style={[styles.panel, styles.centered]}>
          <SymbolView name={{ ios: 'magnifyingglass', android: 'search_off', web: 'search_off' }} size={36} tintColor={theme.textSecondary} />
          <ThemedText type="headline" color={theme.text}>{t('scanner.notFoundTitle')}</ThemedText>
          <ThemedText type="caption" color={theme.textSecondary}>{code}</ThemedText>
          <ThemedText type="small" color={theme.textSecondary} style={styles.centerText}>{t('scanner.notFoundMessage')}</ThemedText>
          <Pressable onPress={() => setStep('create')} style={styles.primaryButton}>
            <ThemedText type="smallBold" color="#ffffff">{t('scanner.addProduct')}</ThemedText>
          </Pressable>
          <Pressable onPress={() => backToCamera()} hitSlop={8}>
            <ThemedText type="smallBold" color={theme.accent}>{t('scanner.scanAgain')}</ThemedText>
          </Pressable>
        </View>;
    }
    if (step === 'create' || (step === 'edit' && product)) {
      return <ScrollView style={styles.panelScroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.panelContent}>
          {step === 'create' && <ThemedText type="small" color={theme.textSecondary}>{t('scanner.createHint')}</ThemedText>}
          <IngredientForm ingredient={step === 'edit' ? product : undefined} initialBarcode={code} onSaved={step === 'edit' ? handleEdited : handleCreated} onCancel={() => step === 'edit' ? setStep('card') : setStep('notFound')} />
        </ScrollView>;
    }
    if (step === 'card') {
      if (!product) {
        return <View style={[styles.panel, styles.centered]}>
            <ActivityIndicator size="large" color={theme.accent} />
          </View>;
      }
      return <ScrollView style={styles.panelScroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.panelContent}>
          <ProductCard key={product.id} product={product} actionLabel={actionLabel} onConfirm={onConfirm} onEdit={() => setStep('edit')} onScanAgain={() => backToCamera()} />
        </ScrollView>;
    }
    // camera / manual
    return <>
        {step === 'manual' ? <View style={[styles.cameraFill, styles.manualBox]}>
            <ThemedText type="headline" color={theme.text}>{t('scanner.manualTitle')}</ThemedText>
            <TextInput selectionColor="#1B5E20" value={typedCode} onChangeText={setTypedCode} keyboardType="number-pad" autoFocus maxLength={20} placeholder={t('scanner.manualPlaceholder')} placeholderTextColor={theme.textSecondary} onSubmitEditing={handleManualSubmit} style={[styles.manualInput, { color: theme.text, borderColor: theme.border }]} />
            <Pressable onPress={handleManualSubmit} style={styles.primaryButton}>
              <ThemedText type="smallBold" color="#ffffff">{t('scanner.find')}</ThemedText>
            </Pressable>
          </View> : renderCamera()}

        {notice && <View style={[styles.notice, { backgroundColor: theme.warning }]}>
            <ThemedText type="small" color="#ffffff" style={styles.centerText}>{notice}</ThemedText>
          </View>}

        <View style={[styles.bottomPanel, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.bottomActions}>
            <Pressable onPress={() => { setNotice(null); setStep(step === 'manual' ? 'camera' : 'manual'); }} style={styles.outlineButton}>
              <SymbolView name={step === 'manual' ? { ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' } : { ios: 'keyboard', android: 'keyboard', web: 'keyboard' }} size={16} tintColor={theme.accent} />
              <ThemedText type="smallBold" color={theme.accent}>{step === 'manual' ? t('scanner.backToCamera') : t('scanner.enterManually')}</ThemedText>
            </Pressable>
          </View>
          {recent.length > 0 && <>
              <ThemedText type="smallBold" color={theme.text}>{t('scanner.recent')}</ThemedText>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recentList} keyboardShouldPersistTaps="handled">
                {recent.map(raw => <Pressable key={raw.id} onPress={() => openRecent(raw.id)} style={styles.recentItem}>
                    <RecipeImage uri={toThumbUrl(raw.image_url)} fallbackUri={toFileUrl(raw.image_url)} style={styles.recentImage} iconSize={18} icon={{ ios: 'barcode', android: 'barcode', web: 'barcode' }} contentFit="contain" />
                    <ThemedText type="caption" color={theme.text} numberOfLines={2} style={styles.recentName}>{raw.name}</ThemedText>
                  </Pressable>)}
              </ScrollView>
            </>}
        </View>
      </>;
  }

  const isCameraStep = step === 'camera';
  const headerColor = isCameraStep ? '#ffffff' : theme.text;

  return <View style={[styles.screen, isCameraStep && styles.screenDark]}>
        <ScanHeader title={t('scanner.title')} onClose={onClose} color={headerColor} overlay={isCameraStep} showTorch={isCameraStep && Boolean(permission?.granted)} isTorchOn={isTorchOn} onToggleTorch={() => setIsTorchOn(current => !current)} />
        {renderBody()}
      </View>;
});

export default ProductScanner;

const createStyles = theme => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.background },
  screenDark: { backgroundColor: '#000000' },
  centered: { alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  centerText: { textAlign: 'center' },
  cameraFill: { flex: 1, padding: Spacing.five },
  manualBox: { backgroundColor: theme.background, justifyContent: 'center', gap: Spacing.three },
  manualInput: { borderWidth: 1.5, borderRadius: 14, paddingHorizontal: Spacing.three, paddingVertical: Spacing.three, fontSize: 22, fontWeight: '700', letterSpacing: 2, textAlign: 'center' },
  notice: { marginHorizontal: Spacing.four, marginBottom: Spacing.two, borderRadius: 12, padding: Spacing.two + 2 },
  bottomPanel: { backgroundColor: theme.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: Spacing.four, paddingHorizontal: Spacing.four, gap: Spacing.three },
  bottomActions: { flexDirection: 'row', gap: Spacing.two },
  outlineButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, borderWidth: 1.5, borderColor: theme.accent, borderRadius: 14, paddingVertical: Spacing.three },
  recentList: { gap: Spacing.three, paddingRight: Spacing.four },
  recentItem: { width: 76, gap: 4, alignItems: 'center' },
  recentImage: { width: 64, height: 64, borderRadius: 14, backgroundColor: '#ffffff', borderWidth: 1, borderColor: theme.border },
  recentName: { textAlign: 'center' },
  panel: { flex: 1, padding: Spacing.four },
  panelScroll: { flex: 1 },
  panelContent: { gap: Spacing.three, padding: Spacing.four, paddingBottom: Spacing.six },
  primaryButton: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: theme.accent, borderRadius: 14, paddingVertical: Spacing.three, paddingHorizontal: Spacing.five }
});
