import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import ProductScanner from '@/components/product/product-scanner';
import { ThemedText } from '@/components/themed-text';
import { SymbolView } from '@/components/ui/symbol-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatUnit } from '@/lib/ingredientUnits';
import { productFoodLogFields } from '@/lib/products';
import { foodLogStore } from '@/store/foodLogStore';

/**
 * Home shortcut to the barcode scanner: the product picked on its card goes
 * to the food log of the day selected on the home screen, as a snack.
 */
export function ScanProductCard({ date }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  function handleConfirm(pick) {
    const fields = productFoodLogFields(pick, formatUnit(t, pick.unit));
    foodLogStore.logMeal({ date, mealType: 'snack', ...fields });
    setIsScannerOpen(false);
    Alert.alert(t('scanner.addedTitle'), t('scanner.addedMessage', { name: pick.ingredient.name, calories: fields.manualCalories }));
  }

  return <>
      <Pressable onPress={() => setIsScannerOpen(true)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        <View style={styles.icon}>
          <SymbolView name={{ ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }} size={22} tintColor="#ffffff" />
        </View>
        <View style={styles.text}>
          <ThemedText type="smallBold" color={theme.text}>{t('scanner.homeTitle')}</ThemedText>
          <ThemedText type="caption" color={theme.textSecondary}>{t('scanner.homeSubtitle')}</ThemedText>
        </View>
        <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={16} tintColor={theme.textSecondary} />
      </Pressable>
      <ProductScanner visible={isScannerOpen} onClose={() => setIsScannerOpen(false)} actionLabel={t('scanner.addToDiary')} onConfirm={handleConfirm} />
    </>;
}

const createStyles = theme => StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, backgroundColor: theme.background, borderColor: theme.border, borderWidth: 1, borderRadius: 20, padding: Spacing.three },
  pressed: { opacity: 0.85 },
  icon: { width: 44, height: 44, borderRadius: 14, backgroundColor: theme.accent, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 }
});
