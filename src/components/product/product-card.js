import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { RecipeImage } from '@/components/ui/recipe-image';
import { SymbolView } from '@/components/ui/symbol-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity, formatUnit, parseQuantity } from '@/lib/ingredientUnits';
import { formatNutrientAmount, MINERAL_ROWS, NUTRIENT_ROWS, nonZeroRows, VITAMIN_ROWS } from '@/lib/nutrientRows';
import { scaleIngredient } from '@/lib/nutrition';
import { openFoodFactsUrl } from '@/lib/products';

const WATER_BLUE = '#2F80ED';
const FAT_ORANGE = '#F2994A';
const CARBS_PURPLE = '#9B51E0';
const PRODUCT_ICON = { ios: 'barcode', android: 'barcode', web: 'barcode' };

function isLiquid(product) {
  return product.defaultUnit === 'ml' || product.defaultUnit === 'l';
}

/** Units offered for a product: g or ml, plus "piece" when the maker's portion weight is known. */
export function productUnits(product) {
  const units = [isLiquid(product) ? 'ml' : 'g'];
  if (product.gramsPerUnit?.piece > 0) units.push('piece');
  return units;
}

function defaultAmount(product) {
  return product.gramsPerUnit?.piece > 0 ? { unit: 'piece', quantity: '1' } : { unit: productUnits(product)[0], quantity: '100' };
}

/**
 * A product found by barcode (an ingredient view model with kind 'product'):
 * picture, name, barcode, КБЖУ and other nutrients per 100 g/ml, an amount
 * picker and the caller's action ("Add to food log" / "Add to recipe").
 *
 * `onConfirm({ ingredient, quantity, unit, profile })` — quantity is a number,
 * profile the nutrition of that amount. `onEdit` is shown for the user's own
 * private product.
 */
export function ProductCard({ product, actionLabel, onConfirm, onEdit, onScanAgain }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [amount, setAmount] = useState(() => defaultAmount(product));
  const quantity = parseQuantity(amount.quantity);
  const portion = scaleIngredient(product, quantity, amount.unit);
  const { nutrition, vitamins, minerals } = product.per100g;
  const per100Label = isLiquid(product) ? '100 ml' : '100 g';
  const stats = [
    { key: 'calories', label: t('recipes.calories'), unit: t('common.kcal'), color: theme.primary },
    { key: 'protein', label: t('home.protein'), unit: 'g', color: WATER_BLUE },
    { key: 'fat', label: t('home.fat'), unit: 'g', color: FAT_ORANGE },
    { key: 'carbs', label: t('home.carbs'), unit: 'g', color: CARBS_PURPLE }
  ];
  const detailRows = [
    ...nonZeroRows(NUTRIENT_ROWS, nutrition).map(row => ({ ...row, value: nutrition[row.key] })),
    ...nonZeroRows(VITAMIN_ROWS, vitamins).map(row => ({ ...row, value: vitamins[row.key] })),
    ...nonZeroRows(MINERAL_ROWS, minerals).map(row => ({ ...row, value: minerals[row.key] }))
  ];

  function selectUnit(unit) {
    setAmount({ unit, quantity: unit === 'piece' ? '1' : '100' });
  }

  return <View style={styles.container}>
      <View style={styles.headerRow}>
        <RecipeImage uri={product.thumbUrl} fallbackUri={product.imageUrl} style={styles.image} iconSize={30} icon={PRODUCT_ICON} contentFit="contain" />
        <View style={styles.flex1}>
          <ThemedText type="headline" color={theme.text} numberOfLines={3}>{product.name}</ThemedText>
          {product.barcode && <ThemedText type="caption" color={theme.textSecondary}>{t('scanner.barcode', { code: product.barcode })}</ThemedText>}
          {product.isEditable && <View style={[styles.badge, { backgroundColor: theme.accentSoft }]}>
              <ThemedText type="caption" color={theme.accent} style={styles.bold}>{t('scanner.myProduct')}</ThemedText>
            </View>}
        </View>
      </View>

      <View style={[styles.card, styles.statsCard]}>
        {stats.map(stat => <View key={stat.key} style={styles.statItem}>
            <ThemedText type="smallBold" color={stat.color}>{formatNutrientAmount(nutrition[stat.key])} {stat.unit}</ThemedText>
            <ThemedText type="caption" color={stat.color}>{stat.label}</ThemedText>
          </View>)}
      </View>
      <ThemedText type="caption" color={theme.textSecondary} style={styles.perLabel}>{t('ingredients.perAmount', { amount: per100Label })}</ThemedText>

      <View style={styles.card}>
        <ThemedText type="smallBold" color={theme.text}>{t('scanner.amount')}</ThemedText>
        <View style={styles.amountRow}>
          <View style={[styles.quantityBox, { backgroundColor: theme.accentSoft }]}>
            <TextInput selectionColor="#1B5E20" value={amount.quantity} onChangeText={value => setAmount(current => ({ ...current, quantity: value }))} keyboardType="decimal-pad" style={styles.quantityInput} />
          </View>
          <View style={styles.unitRow}>
            {productUnits(product).map(unit => {
            const isActive = unit === amount.unit;
            return <Pressable key={unit} onPress={() => selectUnit(unit)} style={[styles.unitChip, isActive && styles.unitChipActive]}>
                  <ThemedText type="smallBold" color={isActive ? '#ffffff' : theme.text}>{formatUnit(t, unit)}</ThemedText>
                </Pressable>;
          })}
          </View>
        </View>
        {amount.unit === 'piece' && <ThemedText type="caption" color={theme.textSecondary}>{t('scanner.pieceWeight', { amount: formatQuantity(product.gramsPerUnit.piece), unit: isLiquid(product) ? 'ml' : 'g' })}</ThemedText>}
        <ThemedText type="small" color={theme.primary} style={styles.bold}>
          {t('scanner.portionCalories', { calories: Math.round(portion.nutrition.calories), amount: `${formatQuantity(quantity)} ${formatUnit(t, amount.unit)}` })}
        </ThemedText>
      </View>

      <Pressable onPress={() => onConfirm({ ingredient: product, quantity, unit: amount.unit, profile: portion })} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
        <ThemedText type="smallBold" color="#ffffff">{actionLabel}</ThemedText>
      </Pressable>

      <View style={styles.secondaryRow}>
        {onScanAgain && <Pressable onPress={onScanAgain} style={styles.secondaryButton} hitSlop={6}>
            <SymbolView name={{ ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }} size={16} tintColor={theme.accent} />
            <ThemedText type="smallBold" color={theme.accent}>{t('scanner.scanAgain')}</ThemedText>
          </Pressable>}
        {product.isEditable && onEdit && <Pressable onPress={onEdit} style={styles.secondaryButton} hitSlop={6}>
            <SymbolView name={{ ios: 'pencil', android: 'edit', web: 'edit' }} size={15} tintColor={theme.accent} />
            <ThemedText type="smallBold" color={theme.accent}>{t('common.edit')}</ThemedText>
          </Pressable>}
      </View>

      {detailRows.length > 0 && <View style={styles.card}>
          <ThemedText type="smallBold" color={theme.text}>{t('recipes.nutrients')}</ThemedText>
          {detailRows.map((row, index) => <View key={row.key} style={[styles.listRow, index === detailRows.length - 1 && styles.listRowLast]}>
              <ThemedText type="small" color={theme.text}>{t(row.labelKey)}</ThemedText>
              <ThemedText type="small" color={theme.textSecondary}>{formatNutrientAmount(row.value)} {row.unit}</ThemedText>
            </View>)}
        </View>}

      {/* ODbL requires crediting Open Food Facts for data taken from it. */}
      {product.source === 'openfoodfacts' && <Pressable onPress={() => product.barcode && Linking.openURL(openFoodFactsUrl(product.barcode))} style={styles.sourceRow} hitSlop={6}>
          <ThemedText type="caption" color={theme.textSecondary}>{t('scanner.sourceOff')}</ThemedText>
          <SymbolView name={{ ios: 'arrow.up.right.square', android: 'open_in_new', web: 'open_in_new' }} size={12} tintColor={theme.textSecondary} />
        </Pressable>}
    </View>;
}

const createStyles = theme => StyleSheet.create({
  container: { gap: Spacing.three },
  flex1: { flex: 1, gap: 4 },
  bold: { fontWeight: '700' },
  pressed: { opacity: 0.85 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  image: { width: 88, height: 88, borderRadius: 18, backgroundColor: '#ffffff', borderWidth: 1, borderColor: theme.border },
  badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: Spacing.two + 2, paddingVertical: 3 },
  card: { backgroundColor: theme.background, borderColor: theme.border, borderWidth: 1, borderRadius: 18, padding: Spacing.three, gap: Spacing.two },
  statsCard: { flexDirection: 'row', paddingVertical: Spacing.three, paddingHorizontal: 0 },
  statItem: { flex: 1, alignItems: 'center', gap: 2 },
  perLabel: { textAlign: 'center', marginTop: -Spacing.two },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  quantityBox: { width: 96, borderRadius: 14, paddingHorizontal: Spacing.two },
  quantityInput: { color: theme.text, textAlign: 'center', fontWeight: '700', fontSize: 20, paddingVertical: Spacing.two },
  unitRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  unitChip: { borderWidth: 1.5, borderColor: theme.border, borderRadius: 999, paddingHorizontal: Spacing.three, paddingVertical: 6 },
  unitChipActive: { backgroundColor: theme.accent, borderColor: theme.accent },
  primaryButton: { alignItems: 'center', justifyContent: 'center', backgroundColor: theme.accent, borderRadius: 14, paddingVertical: Spacing.three, minHeight: 48 },
  secondaryRow: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.five },
  secondaryButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: Spacing.one },
  listRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: Spacing.two, borderBottomWidth: 1, borderBottomColor: theme.border },
  listRowLast: { borderBottomWidth: 0 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: Spacing.two }
});
