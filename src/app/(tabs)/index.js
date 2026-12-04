import { useEffect, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { SymbolView } from '@/components/ui/symbol-view';
import { observer } from 'mobx-react-lite';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { ArticleCard } from '@/components/home/article-card';
import { PersonSwitcher } from '@/components/people/person-switcher';
import { DateStrip } from '@/components/home/date-strip';
import { MacroCard } from '@/components/home/macro-card';
import { MealRow } from '@/components/home/meal-row';
import { NutritionScoreCard } from '@/components/home/nutrition-score-card';
import { FastingCard } from '@/components/home/fasting-card';
import { ScanProductCard } from '@/components/home/scan-product-card';
import { StepsCard } from '@/components/home/steps-card';
import { WaterCard } from '@/components/home/water-card';
import { WavingHand } from '@/components/home/waving-hand';
import TermsAcceptanceModal from '@/components/terms-acceptance-modal';
import { ThemedText } from '@/components/themed-text';
import { CalorieRing } from '@/components/ui/calorie-ring';
import { EmptyState } from '@/components/ui/empty-state';
import { GuestLockOverlay } from '@/components/ui/guest-lock-overlay';
import { PremiumCard } from '@/components/ui/premium-card';
import { ScreenScrollView } from '@/components/ui/screen-scroll-view';
import { SectionHeader } from '@/components/ui/section-header';
import { getIngredientById, getRecipeById } from '@/data/catalog';
import { useImageFallback } from '@/hooks/useImageFallback';
import { useDailyNutrition } from '@/hooks/useDailyNutrition';
import { useNutritionScore } from '@/hooks/useNutritionScore';
import { useStepCount } from '@/hooks/useStepCount';
import { calculateDailyTargets, planItemNutrition, scaleForServings } from '@/lib/nutrition';
import { findAllergenConflicts } from '@/lib/allergens';
import { GUEST_MOCK_PROFILE } from '@/lib/guestMockProfile';
import { generateDailyMealPlan } from '@/lib/mealPlanGenerator';
import { planningCalories } from '@/lib/mealPlanning';
import { todayKey } from '@/lib/date';
import { avatarSources, recipeImageUri, recipeThumbUri } from '@/lib/recipeImage';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { articleStore } from '@/store/articleStore';
import { authStore } from '@/store/authStore';
import { localeStore } from '@/store/localeStore';
import { subscriptionStore } from '@/store/subscriptionStore';
import { foodLogStore } from '@/store/foodLogStore';
import { mealPlanStore } from '@/store/mealPlanStore';
import { peopleStore } from '@/store/peopleStore';
import { profileStore } from '@/store/profileStore';
import { waterStore } from '@/store/waterStore';
import { router } from 'expo-router';
const MEAL_ORDER = ['breakfast', 'brunch', 'lunch', 'dinner', 'snack'];
function HomeScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const profile = authStore.isGuest ? GUEST_MOCK_PROFILE : profileStore.activeProfile;
  const avatarSource = avatarSources(profile);
  const avatar = useImageFallback(avatarSource.uri, avatarSource.fallbackUri);
  const [date, setDate] = useState(todayKey());
  const { total } = useDailyNutrition(date);
  const scoreResult = useNutritionScore(date);
  const { steps } = useStepCount();
  const waterMl = waterStore.totalForDate(date);
  const addWater = waterStore.addWater;
  const planItems = mealPlanStore.itemsForDate(date);
  const loggedEntries = foodLogStore.entriesForDate(date);
  const targets = useMemo(() => profile ? calculateDailyTargets(profile) : undefined, [profile]);
  useEffect(() => {
    if (!targets || !subscriptionStore.hasAccess) return;
    const today = todayKey();
    if (mealPlanStore.itemsForDate(today).length > 0) return;
    const generated = generateDailyMealPlan(planningCalories(targets), { allergies: profile?.preferences?.allergies });
    generated.forEach(item => mealPlanStore.addItem({ date: today, ...item }));
  }, [targets, subscriptionStore.hasAccess]);
  useEffect(() => {
    if (!localeStore.hasHydrated) return;
    articleStore.ensureTodayArticle(todayKey(), localeStore.language);
  }, [localeStore.hasHydrated, localeStore.language]);
  const nextMeal = useMemo(() => {
    const loggedRecipeIds = new Set(loggedEntries.map(entry => `${entry.mealType}:${entry.recipeId}`));
    const pending = planItems.filter(item => !loggedRecipeIds.has(`${item.mealType}:${item.recipeId}`)).sort((a, b) => MEAL_ORDER.indexOf(a.mealType) - MEAL_ORDER.indexOf(b.mealType));
    const item = pending[0];
    if (!item) return undefined;
    const recipe = getRecipeById(item.recipeId);
    if (!recipe) return undefined;
    const calories = scaleForServings(planItemNutrition(recipe, item, getIngredientById), item.servings).nutrition.calories;
    return {
      id: item.id,
      recipe,
      mealType: item.mealType,
      calories,
      servings: item.servings
    };
  }, [planItems, loggedEntries]);
  const allMealsEaten = planItems.length > 0 && planItems.every(item => loggedEntries.some(entry => entry.mealType === item.mealType && entry.recipeId === item.recipeId));
  if (!profile || !targets) return null;
  const consumedCalories = Math.round(total.nutrition.calories);
  // Steps come from this phone, so they only describe the account owner.
  const isMe = peopleStore.currentPersonId === null;
  const burnedCalories = isMe ? Math.round(steps * profile.weightKg * 0.0005) : 0;
  const remainingCalories = Math.max(0, targets.calories - consumedCalories);
  // photoUrl (backend filename) wins when present — same priority as the Profile screen.
  const avatarUri = avatar.uri;
  return <GuestLockOverlay message={t('auth.guestLockedHome')}>
      <TermsAcceptanceModal />
      <ScreenScrollView isTabScreen gap={Spacing.three}>
      <Pressable onPress={() => router.push('/profile')} style={styles.headerRow}>
        <PersonSwitcher variant="avatarBadge">
          <View style={styles.avatar}>
            {avatarUri ? <Image source={{ uri: avatarUri }} style={styles.avatarImage} contentFit="cover" cachePolicy="memory-disk" onError={() => {
              avatar.onError();
              if (!profile.photoUrl) profileStore.updateProfile({ photoUri: null });
            }} /> : <SymbolView name={{ ios: 'person.fill', android: 'person', web: 'person' }} size={22} tintColor={theme.accent} />}
          </View>
        </PersonSwitcher>
        <View style={styles.headerTextColumn}>
          <View style={styles.greetingRow}>
            <ThemedText type="headline" style={styles.name} color={theme.text} numberOfLines={1}>
              {t('home.greeting')}, {profile.name.split(' ')[0]}
            </ThemedText>
            <WavingHand size={24} />
          </View>
          <ThemedText type="small" color={theme.textSecondary}>
            {t('home.trackSubtitle')}
          </ThemedText>
        </View>
        <View style={styles.settingsButton}>
          <SymbolView name={{ ios: 'gearshape', android: 'settings', web: 'settings' }} size={30} tintColor={theme.textSecondary} />
        </View>
      </Pressable>

      <DateStrip selectedDate={date} onSelectDate={setDate} style={styles.dateStrip} />

      <View style={styles.nutritionCard}>
        <View style={styles.nutritionHeader}>
          <ThemedText type="smallBold" color={theme.text}>{t('home.dailyCalories')}</ThemedText>
          <View style={styles.calorieBadge}>
            <ThemedText type="caption" style={styles.calorieBadgeText} color={theme.accent}>
              {targets.calories} {t('home.kcalGoal')}
            </ThemedText>
          </View>
        </View>
        <View style={styles.ringRow}>
          <CalorieRing consumed={total.nutrition.calories} target={targets.calories} size={140} strokeWidth={12} />
          <View style={styles.calorieStatsColumn}>
            <View style={styles.calorieStatRow}>
              <SymbolView name={{ ios: 'fork.knife', android: 'restaurant_menu', web: 'restaurant_menu' }} size={18} tintColor={theme.primary} />
              <View>
                <ThemedText type="smallBold" style={styles.calorieStatValue} color={theme.primary}>{consumedCalories} {t('common.kcal')}</ThemedText>
                <ThemedText type="caption" color={theme.textSecondary}>{t('home.consumed')}</ThemedText>
              </View>
            </View>
            <View style={styles.calorieStatRow}>
              <SymbolView name={{ ios: 'flame.fill', android: 'local_fire_department', web: 'local_fire_department' }} size={18} tintColor={theme.warning} />
              <View>
                <ThemedText type="smallBold" style={styles.calorieStatValue} color={theme.warning}>{burnedCalories} {t('common.kcal')}</ThemedText>
                <ThemedText type="caption" color={theme.textSecondary}>{t('home.burned')}</ThemedText>
              </View>
            </View>
            <View style={styles.calorieStatRow}>
              <SymbolView name={{ ios: 'gauge', android: 'speed', web: 'speed' }} size={18} tintColor={theme.secondary} />
              <View>
                <ThemedText type="smallBold" style={styles.calorieStatValue} color={theme.secondary}>{remainingCalories} {t('common.kcal')}</ThemedText>
                <ThemedText type="caption" color={theme.textSecondary}>{t('home.remaining')}</ThemedText>
              </View>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.macroRow}>
        <MacroCard label={t('home.protein')} value={total.nutrition.protein} target={targets.protein} color="#2F80ED" trackColor="#DCEBFC" detailed />
        <MacroCard label={t('home.fat')} value={total.nutrition.fat} target={targets.fat} color="#F2994A" trackColor="#FCE7D3" detailed />
        <MacroCard label={t('home.carbs')} value={total.nutrition.carbs} target={targets.carbs} color="#9B51E0" trackColor="#EEE0FA" detailed />
      </View>

      <ScanProductCard date={date} />

      <WaterCard consumedMl={waterMl} targetMl={targets.water} onAdd={amount => addWater(date, amount)} />

      {isMe && <StepsCard />}

      {isMe && <FastingCard />}

      {scoreResult && <NutritionScoreCard score={scoreResult.score} explanation={scoreResult.explanation} />}

      <PremiumCard />

      {nextMeal ? <View style={styles.section}>
          <SectionHeader title={t('home.nextMeal')} />
          <MealRow recipeId={nextMeal.recipe.id} planItemId={nextMeal.id} mealType={nextMeal.mealType} title={nextMeal.recipe.title} imageUrl={recipeThumbUri(nextMeal.recipe)} fallbackImageUrl={recipeImageUri(nextMeal.recipe)} calories={nextMeal.calories} servings={nextMeal.servings} allergens={findAllergenConflicts(nextMeal.recipe, profile?.preferences?.allergies)} />
        </View> : <View style={styles.section}>
          <SectionHeader title={t('home.nextMeal')} />
          {allMealsEaten ? <View style={styles.planCompleteCard}>
              <View style={styles.planCompleteIconWrapper}>
                <SymbolView name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} size={32} tintColor="#ffffff" />
              </View>
              <ThemedText type="headline" color={theme.text} style={styles.centerText}>
                {t('home.planCompleteTitle')}
              </ThemedText>
              <ThemedText type="small" color={theme.textSecondary} style={styles.centerText}>
                {t('home.planCompleteMessage')}
              </ThemedText>
            </View> : <EmptyState icon={{
        ios: 'fork.knife',
        android: 'restaurant_menu',
        web: 'restaurant_menu'
      }} title={t('home.emptyDayTitle')} message={t('home.emptyDayMessage')} actionLabel={t('home.browseRecipes')} onAction={() => router.push('/recipes')} />}
        </View>}

      <SectionHeader title={t('articles.title')} seeAllHref="/articles" />
      <ArticleCard article={articleStore.todayArticle} onPress={() => router.push({ pathname: '/article/[id]', params: { id: articleStore.todayArticle.id } })} />
    </ScreenScrollView>
    </GuestLockOverlay>;
}
export default observer(HomeScreen);
const createStyles = theme => StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three
  },
  avatarImage: {
    width: '100%',
    height: '100%'
  },
  avatar: {
    overflow: 'hidden',
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.background,
    borderWidth: 2,
    borderColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center'
  },
  settingsButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTextColumn: {
    flex: 1,
    gap: Spacing.half
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one
  },
  name: {
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22
  },
  dateStrip: {
    marginTop: -Spacing.one
  },
  nutritionCard: {
    backgroundColor: theme.background,
    borderColor: theme.accent,
    borderWidth: 1,
    borderRadius: 20,
    padding: Spacing.three,
    gap: Spacing.four
  },
  nutritionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  calorieBadge: {
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one
  },
  calorieBadgeText: {
    fontWeight: '700'
  },
  calorieStatValue: {
    fontSize: 16,
    lineHeight: 22
  },
  ringRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four
  },
  calorieStatsColumn: {
    gap: Spacing.three
  },
  calorieStatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one
  },
  macroRow: {
    flexDirection: 'row',
    gap: Spacing.two
  },
  section: {
    gap: Spacing.three
  },
  mealList: {
    gap: Spacing.two
  },
  planCompleteCard: {
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: theme.accentSoft,
    borderColor: theme.accent,
    borderWidth: 1.5,
    borderRadius: 20,
    paddingVertical: Spacing.five,
    paddingHorizontal: Spacing.four
  },
  planCompleteIconWrapper: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center'
  },
  centerText: {
    textAlign: 'center'
  }
});
