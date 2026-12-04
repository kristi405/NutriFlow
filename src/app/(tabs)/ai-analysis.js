import { useCallback, useEffect, useMemo, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from '@/components/ui/symbol-view';
import { observer } from 'mobx-react-lite';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemedText } from '@/components/themed-text';
import { PersonAvatar } from '@/components/people/person-avatar';
import { PersonSwitcher } from '@/components/people/person-switcher';
import { EmptyState } from '@/components/ui/empty-state';
import { GuestLockOverlay } from '@/components/ui/guest-lock-overlay';
import { ScreenScrollView } from '@/components/ui/screen-scroll-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/lib/api';
import { isRateLimitedError, rateLimitMessage } from '@/lib/apiErrors';
import { ensurePremium } from '@/lib/premium';
import { formatReportDate } from '@/lib/labReportAdapter';
import { analysisUsageStore } from '@/store/analysisUsageStore';
import { authStore } from '@/store/authStore';
import { labReportStore } from '@/store/labReportStore';
import { localeStore } from '@/store/localeStore';
import { profileStore } from '@/store/profileStore';
import { subscriptionStore } from '@/store/subscriptionStore';

// The backend rejects anything larger (jpeg/png/webp/pdf, 5 MB).
const MAX_FILE_BYTES = 5 * 1024 * 1024;
// Right after a purchase the server may still see "no subscription" for up to
// ~30 s (it asks RevenueCat) — a 402 then is retried a few times.
const PURCHASE_SYNC_RETRY_DELAYS_MS = [5000, 10000, 15000];

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// nextAvailableAt is a UTC timestamp — shown as the local calendar day.
function formatAvailableDate(iso, locale) {
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long' });
}

// Upload refusals the server explains with a `code` (see NUTRIFLOW_BACKEND
// API.md, «Лимиты разбора») → the message to show. 402 and the plan limit
// are handled separately (paywall / limit alert).
const UPLOAD_ERROR_KEYS = {
  ANALYSIS_IN_PROGRESS: 'aiAnalysis.errorInProgress',
  TOO_MANY_ATTEMPTS: 'aiAnalysis.errorTooManyAttempts',
  SERVICE_BUSY: 'aiAnalysis.errorServiceBusy',
  PDF_TOO_MANY_PAGES: 'aiAnalysis.errorPdfTooManyPages',
  PDF_UNREADABLE: 'aiAnalysis.errorPdfUnreadable'
};

const STEPS = [
  { icon: { ios: 'doc.badge.plus', android: 'note_add', web: 'note_add' }, titleKey: 'aiAnalysis.step1Title', subtitleKey: 'aiAnalysis.step1Subtitle' },
  { icon: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }, titleKey: 'aiAnalysis.step2Title', subtitleKey: 'aiAnalysis.step2Subtitle' },
  { icon: { ios: 'heart.text.square.fill', android: 'favorite', web: 'favorite' }, titleKey: 'aiAnalysis.step3Title', subtitleKey: 'aiAnalysis.step3Subtitle' }
];

const SOURCES = [
  { key: 'camera', labelKey: 'recipes.takePhoto', icon: { ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' } },
  { key: 'library', labelKey: 'recipes.chooseFromLibrary', icon: { ios: 'photo.fill', android: 'photo_library', web: 'photo_library' } },
  { key: 'pdf', labelKey: 'aiAnalysis.choosePdf', icon: { ios: 'doc.fill', android: 'description', web: 'description' } }
];

// Pickers don't always report a size, and the backend answers an oversized
// upload by dropping the connection — which the app only sees as a generic
// "Network request failed" — so the real size is read from disk.
function readFileSize(asset) {
  try {
    return new File(asset.uri).size ?? asset.fileSize ?? asset.size;
  } catch {
    return asset.fileSize ?? asset.size;
  }
}

function toUploadFile(asset, fallbackName, fallbackMime) {
  return {
    uri: asset.uri,
    name: asset.fileName ?? asset.name ?? fallbackName,
    mimeType: asset.mimeType ?? fallbackMime,
    size: readFileSize(asset)
  };
}

async function pickFile(source, t) {
  if (source === 'pdf') {
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    return result.canceled ? null : toUploadFile(result.assets[0], `lab-${Date.now()}.pdf`, 'application/pdf');
  }
  const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(t('common.errorTitle'), t('common.errorDefault'));
    return null;
  }
  // No cropping — a lab sheet is usually tall/multi-column and cropping it would cut off results.
  // Phone cameras produce very large JPEGs; 0.5 keeps a readable page well under the 5 MB limit.
  const options = { mediaTypes: ['images'], quality: 0.5 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  return result.canceled ? null : toUploadFile(result.assets[0], `lab-${Date.now()}.jpg`, 'image/jpeg');
}

function AiAnalysisScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [isSourceSheetOpen, setIsSourceSheetOpen] = useState(false);
  const [pendingConsentFile, setPendingConsentFile] = useState(null);
  const { isLoading, isUploading, hasError } = labReportStore;
  const reports = labReportStore.visibleReports;
  const locale = localeStore.language;

  const userId = authStore.currentUser?.id;
  const { quota } = labReportStore;
  const isQuotaSpent = quota?.remaining === 0;

  useEffect(() => {
    labReportStore.loadReports();
  }, []);

  // The server owns the limit — refresh what's left whenever the tab is shown,
  // the account changes or a subscription is bought.
  const isPremium = subscriptionStore.isPremium;
  useFocusEffect(useCallback(() => {
    if (userId) labReportStore.loadQuota();
    // isPremium isn't read inside — it's a trigger: a purchase changes the quota.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isPremium]));

  function showLimitReached(nextAvailableAt, plan) {
    const date = nextAvailableAt ? formatAvailableDate(nextAvailableAt, locale) : null;
    const message = date ? t('aiAnalysis.limitReachedMessage', { date }) : t('aiAnalysis.limitReachedNoDate');
    // A weekly plan gets 1 analysis a week; the monthly one 2 a month.
    if (plan === 'week') {
      Alert.alert(t('aiAnalysis.limitReachedTitle'), `${message}\n\n${t('aiAnalysis.limitUpgradeHint')}`, [{ text: t('common.close'), style: 'cancel' }, { text: t('aiAnalysis.limitUpgradeButton'), onPress: () => router.push('/paywall') }]);
      return;
    }
    Alert.alert(t('aiAnalysis.limitReachedTitle'), message);
  }

  // The app's own check is only a hint for the UI — the server decides
  // (402 / 429 on upload). Falls back to the local counter until the
  // server's quota has loaded.
  function handleUploadPress() {
    if (!ensurePremium()) return;
    if (quota) {
      // Just bought: the server may still say "none" for a few seconds — let the upload retry.
      if (quota.plan === 'none' && !subscriptionStore.isPremium) {
        router.push('/paywall');
        return;
      }
      if (isQuotaSpent) {
        showLimitReached(quota.nextAvailableAt, quota.plan);
        return;
      }
    } else if (subscriptionStore.isAvailable && !analysisUsageStore.canUseFreeAnalysis) {
      showLimitReached(analysisUsageStore.nextAvailableAt.toISOString(), null);
      return;
    }
    setIsSourceSheetOpen(true);
  }

  function showUploadError(error) {
    if (error instanceof ApiError) {
      if (error.status === 402 && error.code === 'SUBSCRIPTION_REQUIRED') {
        router.push('/paywall');
        return;
      }
      if (error.status === 429 && error.code === 'LAB_LIMIT_REACHED') {
        labReportStore.applyQuota(error.data);
        showLimitReached(error.data?.nextAvailableAt, error.data?.plan);
        return;
      }
      if (isRateLimitedError(error)) {
        Alert.alert(t('aiAnalysis.uploadErrorTitle'), rateLimitMessage(error, t));
        return;
      }
      const key = UPLOAD_ERROR_KEYS[error.code];
      if (key) {
        Alert.alert(t('aiAnalysis.uploadErrorTitle'), t(key));
        return;
      }
    }
    Alert.alert(t('aiAnalysis.uploadErrorTitle'), error.message ?? t('aiAnalysis.uploadErrorMessage'));
  }

  async function submitReport(file) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const report = await labReportStore.uploadReport(file);
        // A failed parse doesn't count against the limit (server rule, mirrored locally).
        if (subscriptionStore.isAvailable && !report.isFailed) analysisUsageStore.recordUse();
        router.push({ pathname: '/lab-report/[id]', params: { id: report.id } });
        return;
      } catch (error) {
        const isFreshPurchase = error instanceof ApiError && error.status === 402 && subscriptionStore.isPremium;
        if (isFreshPurchase && attempt < PURCHASE_SYNC_RETRY_DELAYS_MS.length) {
          await wait(PURCHASE_SYNC_RETRY_DELAYS_MS[attempt]);
          continue;
        }
        showUploadError(error);
        return;
      }
    }
  }

  function renderQuota() {
    if (!quota || quota.plan === 'none' || isUploading) return null;
    if (isQuotaSpent) {
      return <ThemedText type="caption" color={theme.warning} style={styles.centerText}>
          {quota.nextAvailableAt ? t('aiAnalysis.quotaSpent', { date: formatAvailableDate(quota.nextAvailableAt, locale) }) : t('aiAnalysis.limitReachedNoDate')}
        </ThemedText>;
    }
    return <ThemedText type="caption" color={theme.textSecondary} style={styles.centerText}>
        {t('aiAnalysis.quotaRemaining', { remaining: quota.remaining, limit: quota.limit, days: quota.periodDays })}
      </ThemedText>;
  }

  async function handleSelectSource(source) {
    setIsSourceSheetOpen(false);
    // Let the sheet finish closing before a native picker presents (iOS drops it otherwise).
    await new Promise(resolve => setTimeout(resolve, 350));
    try {
      const file = await pickFile(source, t);
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        Alert.alert(t('aiAnalysis.uploadErrorTitle'), t('aiAnalysis.fileTooLarge'));
        return;
      }
      // The file is only sent anywhere once the person explicitly consents —
      // it's health data, and this is the point it leaves the device for
      // Gemini (via our backend) to read and analyze. See the consent modal below.
      setPendingConsentFile(file);
    } catch (error) {
      Alert.alert(t('aiAnalysis.uploadErrorTitle'), error.message ?? t('aiAnalysis.uploadErrorMessage'));
    }
  }

  function handleConsentAllow() {
    const file = pendingConsentFile;
    setPendingConsentFile(null);
    submitReport(file);
  }

  function handleConsentCancel() {
    setPendingConsentFile(null);
  }

  function handleDelete(id) {
    Alert.alert(t('aiAnalysis.deleteTitle'), t('aiAnalysis.deleteMessage'), [{ text: t('common.cancel'), style: 'cancel' }, {
      text: t('common.delete'),
      style: 'destructive',
      onPress: () => labReportStore.deleteReport(id).catch(() => Alert.alert(t('common.errorTitle'), t('common.errorDefault')))
    }]);
  }

  function renderReports() {
    if (reports.length === 0 && isLoading) {
      return <View style={styles.centered}><ActivityIndicator color={theme.accent} /></View>;
    }
    if (reports.length === 0) {
      return hasError ? <EmptyState icon={{ ios: 'wifi.slash', android: 'wifi_off', web: 'wifi_off' }} title={t('aiAnalysis.loadFailedTitle')} message={t('aiAnalysis.loadFailedMessage')} actionLabel={t('common.retry')} onAction={() => labReportStore.loadReports()} /> : <EmptyState icon={{ ios: 'doc.text.magnifyingglass', android: 'find_in_page', web: 'find_in_page' }} title={t('aiAnalysis.emptyTitle')} message={t('aiAnalysis.emptyMessage')} />;
    }
    return <View style={styles.analysesList}>
        {reports.map(report => <Pressable key={report.id} onPress={() => router.push({ pathname: '/lab-report/[id]', params: { id: report.id } })} style={({ pressed }) => [styles.analysisRow, pressed && styles.pressed]}>
            <View style={[styles.analysisIconWrapper, report.isFailed && { backgroundColor: `${theme.error}22` }]}>
              <SymbolView name={report.isFailed ? { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' } : { ios: 'doc.text.fill', android: 'description', web: 'description' }} size={18} tintColor={report.isFailed ? theme.error : theme.accent} />
            </View>
            <View style={styles.analysisText}>
              <ThemedText type="smallBold" color={theme.text} numberOfLines={1}>
                {report.labName ?? t('aiAnalysis.labReport')}
              </ThemedText>
              <ThemedText type="caption" color={report.isFailed ? theme.error : theme.textSecondary}>
                {report.isFailed ? t('aiAnalysis.parseFailedBadge') : formatReportDate(report.takenAt ?? report.createdAt, locale)}
              </ThemedText>
            </View>
            <Pressable onPress={() => handleDelete(report.id)} hitSlop={8}>
              <SymbolView name={{ ios: 'trash', android: 'delete', web: 'delete' }} size={18} tintColor={theme.textSecondary} />
            </Pressable>
          </Pressable>)}
      </View>;
  }

  return <GuestLockOverlay message={t('auth.guestLockedAnalysis')}>
    <ScreenScrollView isTabScreen gap={Spacing.three}>
      <View style={styles.headerRow}>
        <View style={styles.header}>
          <ThemedText type="title" style={styles.title} color={theme.text}>
            {t('aiAnalysis.title')}
          </ThemedText>
          <ThemedText type="default" color={theme.textSecondary}>
            {t('aiAnalysis.subtitle')}
          </ThemedText>
        </View>
        <PersonSwitcher variant="avatarBadge" size={40}>
          <View style={styles.headerAvatarCircle}>
            <PersonAvatar profile={profileStore.activeProfile} size={36} iconFallback />
          </View>
        </PersonSwitcher>
      </View>

      <View style={styles.uploadCard}>
        <View style={styles.uploadIconWrapper}>
          <SymbolView name={{ ios: 'doc.badge.plus', android: 'note_add', web: 'note_add' }} size={28} tintColor={theme.accent} />
        </View>
        <ThemedText type="headline" color={theme.text} style={styles.centerText}>
          {t('aiAnalysis.uploadTitle')}
        </ThemedText>
        <ThemedText type="small" color={theme.textSecondary} style={styles.centerText}>
          {isUploading ? t('aiAnalysis.analyzingHint') : t('aiAnalysis.uploadSubtitle')}
        </ThemedText>
        {renderQuota()}
        <Pressable onPress={handleUploadPress} disabled={isUploading || isQuotaSpent} style={({ pressed }) => [styles.uploadButton, (pressed || isUploading) && styles.pressed, isQuotaSpent && styles.uploadButtonDisabled]}>
          {isUploading ? <>
              <ActivityIndicator color="#ffffff" />
              <ThemedText type="smallBold" style={styles.uploadButtonText}>{t('aiAnalysis.analyzing')}</ThemedText>
            </> : <>
              <SymbolView name={{ ios: 'arrow.up.doc', android: 'upload_file', web: 'upload_file' }} size={15} tintColor="#ffffff" />
              <ThemedText type="smallBold" style={styles.uploadButtonText}>
                {t('aiAnalysis.uploadButton')}
              </ThemedText>
            </>}
        </Pressable>
      </View>

      <View style={styles.card}>
        <ThemedText type="smallBold" color={theme.text}>
          {t('aiAnalysis.recentAnalyses')}
        </ThemedText>
        {renderReports()}
      </View>

      {reports.length === 0 && <View style={styles.card}>
          <ThemedText type="smallBold" color={theme.text}>
            {t('aiAnalysis.howItWorks')}
          </ThemedText>
          <View style={styles.stepsList}>
            {STEPS.map((step, index) => <View key={step.titleKey} style={styles.stepRow}>
                <View style={styles.stepIconWrapper}>
                  <SymbolView name={step.icon} size={18} tintColor={theme.accent} />
                </View>
                <View style={styles.stepText}>
                  <ThemedText type="smallBold" color={theme.text}>
                    {index + 1}. {t(step.titleKey)}
                  </ThemedText>
                  <ThemedText type="caption" color={theme.textSecondary}>
                    {t(step.subtitleKey)}
                  </ThemedText>
                </View>
              </View>)}
          </View>
        </View>}

      <Modal visible={isSourceSheetOpen} transparent animationType="slide" onRequestClose={() => setIsSourceSheetOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setIsSourceSheetOpen(false)}>
          <Pressable style={[styles.modalSheet, { paddingTop: insets.top + Spacing.four }]} onPress={event => event.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <ThemedText type="smallBold" color={theme.text}>{t('aiAnalysis.uploadTitle')}</ThemedText>
              <Pressable onPress={() => setIsSourceSheetOpen(false)} hitSlop={8} style={[styles.closeButton, { backgroundColor: theme.accent, shadowColor: theme.accent }]}>
                <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={16} weight="semibold" tintColor="#ffffff" />
              </Pressable>
            </View>
            {SOURCES.map(source => <Pressable key={source.key} onPress={() => handleSelectSource(source.key)} style={styles.sourceRow}>
                <View style={styles.analysisIconWrapper}>
                  <SymbolView name={source.icon} size={18} tintColor={theme.accent} />
                </View>
                <ThemedText type="small" color={theme.text}>{t(source.labelKey)}</ThemedText>
              </Pressable>)}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={Boolean(pendingConsentFile)} transparent animationType="fade" onRequestClose={handleConsentCancel}>
        <Pressable style={styles.consentBackdrop} onPress={handleConsentCancel}>
          <Pressable style={[styles.consentCard, { backgroundColor: theme.background }]} onPress={event => event.stopPropagation()}>
            <View style={[styles.consentIconWrapper, { backgroundColor: theme.accentSoft }]}>
              <SymbolView name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }} size={26} tintColor={theme.accent} />
            </View>
            <ThemedText type="headline" color={theme.text} style={styles.center}>{t('aiAnalysis.aiConsentTitle')}</ThemedText>
            <ThemedText type="small" color={theme.textSecondary} style={styles.center}>{t('aiAnalysis.aiConsentMessage')}</ThemedText>
            <View style={styles.consentButtonRow}>
              <Pressable onPress={handleConsentCancel} style={[styles.consentButton, styles.consentButtonOutline, { borderColor: theme.border }]}>
                <ThemedText type="smallBold" color={theme.text}>{t('common.cancel')}</ThemedText>
              </Pressable>
              <Pressable onPress={handleConsentAllow} style={[styles.consentButton, { backgroundColor: theme.accent }]}>
                <ThemedText type="smallBold" color="#ffffff">{t('aiAnalysis.aiConsentAllow')}</ThemedText>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </ScreenScrollView>
  </GuestLockOverlay>;
}

export default observer(AiAnalysisScreen);

const createStyles = theme => StyleSheet.create({
  centered: {
    paddingVertical: Spacing.five,
    alignItems: 'center'
  },
  // Opaque — the sheet below is full screen (flex: 1), so a translucent
  // backdrop would only flash the screen behind through during the
  // keyboard's show/hide animation.
  modalBackdrop: {
    flex: 1,
    backgroundColor: theme.background,
    justifyContent: 'flex-end'
  },
  modalSheet: {
    backgroundColor: theme.background,
    padding: Spacing.four,
    paddingBottom: Spacing.six,
    gap: Spacing.three,
    flex: 1
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 3
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three
  },
  consentBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four
  },
  consentCard: {
    width: '100%',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 24,
    padding: Spacing.five,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 8
  },
  consentIconWrapper: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.one
  },
  center: {
    textAlign: 'center'
  },
  consentButtonRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    width: '100%',
    marginTop: Spacing.two
  },
  consentButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    paddingVertical: Spacing.two + 2
  },
  consentButtonOutline: {
    borderWidth: 1
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three
  },
  header: {
    flex: 1,
    gap: Spacing.half
  },
  headerAvatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center'
  },
  title: {
    fontSize: 32,
    lineHeight: 38
  },
  centerText: {
    textAlign: 'center'
  },
  uploadCard: {
    alignItems: 'center',
    gap: Spacing.one,
    backgroundColor: theme.background,
    borderColor: theme.primary,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 20,
    paddingVertical: Spacing.five,
    paddingHorizontal: Spacing.four
  },
  uploadIconWrapper: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.one
  },
  uploadButtonDisabled: {
    opacity: 0.45
  },
  uploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 140,
    backgroundColor: theme.accent,
    borderRadius: 999,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    marginTop: Spacing.two
  },
  uploadButtonText: {
    color: '#ffffff'
  },
  pressed: {
    opacity: 0.85
  },
  card: {
    gap: Spacing.three,
    backgroundColor: theme.background,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 20,
    padding: Spacing.three
  },
  stepsList: {
    gap: Spacing.three
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two
  },
  stepIconWrapper: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.accentSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepText: {
    flex: 1,
    gap: 2
  },
  analysesList: {
    gap: Spacing.two
  },
  analysisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    padding: Spacing.two
  },
  analysisIconWrapper: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.accentSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  analysisText: {
    flex: 1,
    gap: 2
  }
});
