import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconSymbol } from '@/components/ui/icon-symbol';

const STORAGE_KEYS = {
  FIRST_DAY: '@fudget/firstDayOfUsage',
  EXPENSES: '@fudget/expenses',
};

const SIDEBAR_WIDTH = 280;
const EDGE_SWIPE_ZONE = 80;
const TEXT_LINE_HEIGHT = 24;

function formatDay(date: Date) {
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

function isSameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function getDateKey(d: Date) {
  return d.toISOString().split('T')[0];
}

type LineItem = { itemName: string; price: number };

function parseLine(line: string): LineItem | null {
  const idx = line.indexOf(' - ');
  if (idx === -1) return null;
  const itemName = line.slice(0, idx).trim();
  const priceStr = line.slice(idx + 3).trim().replace(/[$,]/g, '');
  const price = parseFloat(priceStr);
  if (isNaN(price)) return null;
  return { itemName, price };
}

function parseItems(text: string): LineItem[] {
  return text
    .split('\n')
    .map((line) => parseLine(line))
    .filter((x): x is LineItem => x !== null);
}

function getToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseFirstDay(iso: string | null): Date {
  if (!iso) return getToday();
  const d = new Date(iso);
  d.setHours(0, 0, 0, 0);
  return d;
}

function getDaysInRange(from: Date, to: Date): Date[] {
  const list: Date[] = [];
  const current = new Date(from);
  while (current <= to) {
    list.push(new Date(current));
    current.setDate(current.getDate() + 1);
  }
  return list.reverse();
}

export default function RootLayout() {
  const today = useMemo(() => getToday(), []);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [analyticsModalVisible, setAnalyticsModalVisible] = useState(false);
  const [selectedDay, setSelectedDay] = useState<Date>(() => new Date(today));
  const [firstDayOfUsage, setFirstDayOfUsage] = useState<Date | null>(null);
  const [days, setDays] = useState<Record<string, string>>({});
  const [hydrated, setHydrated] = useState(false);

  // Load from local storage on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [firstDayStr, expensesStr] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.FIRST_DAY),
          AsyncStorage.getItem(STORAGE_KEYS.EXPENSES),
        ]);
        if (cancelled) return;
        const first = firstDayStr ? parseFirstDay(firstDayStr) : getToday();
        if (!firstDayStr) {
          await AsyncStorage.setItem(
            STORAGE_KEYS.FIRST_DAY,
            first.toISOString().split('T')[0]
          );
        }
        setFirstDayOfUsage(first);
        setDays(expensesStr ? JSON.parse(expensesStr) : {});
      } catch (e) {
        if (!cancelled) {
          setFirstDayOfUsage(getToday());
          setDays({});
        }
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist expenses and firstDayOfUsage when they change (after hydration)
  useEffect(() => {
    if (!hydrated || firstDayOfUsage == null) return;
    AsyncStorage.setItem(
      STORAGE_KEYS.FIRST_DAY,
      firstDayOfUsage.toISOString().split('T')[0]
    );
    AsyncStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(days));
  }, [hydrated, firstDayOfUsage, days]);

  const daysList = useMemo(() => {
    if (!firstDayOfUsage) return [new Date(today)];
    return getDaysInRange(firstDayOfUsage, today);
  }, [firstDayOfUsage, today]);
  const [slideAnim] = useState(() => new Animated.Value(0));
  const dragStartValue = useRef(0);
  const sidebarOpenRef = useRef(sidebarOpen);
  sidebarOpenRef.current = sidebarOpen;

  const openSidebar = useCallback(() => {
    Keyboard.dismiss();
    setSidebarOpen(true);
    Animated.spring(slideAnim, {
      toValue: SIDEBAR_WIDTH,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();
  }, [slideAnim]);

  const closeSidebar = useCallback(() => {
    Animated.timing(slideAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(() => setSidebarOpen(false));
  }, [slideAnim]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        const { dx, moveX } = gestureState;
        if (sidebarOpenRef.current) {
          return dx < -10;
        }
        const startX = moveX - dx;
        return startX < EDGE_SWIPE_ZONE && dx > 20;
      },
      onPanResponderGrant: () => {
        slideAnim.stopAnimation((value) => {
          dragStartValue.current = value;
        });
      },
      onPanResponderMove: (_, gestureState) => {
        const next = Math.min(
          SIDEBAR_WIDTH,
          Math.max(0, dragStartValue.current + gestureState.dx)
        );
        slideAnim.setValue(next);
        if (next > 0 && !sidebarOpenRef.current) {
          Keyboard.dismiss();
          setSidebarOpen(true);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        const current = dragStartValue.current + gestureState.dx;
        const velocity = gestureState.vx;
        const threshold = SIDEBAR_WIDTH / 2;
        const shouldOpen =
          current > threshold || (current > 0 && velocity > 0.5);
        if (shouldOpen) {
          openSidebar();
        } else {
          closeSidebar();
        }
      },
    })
  ).current;

  const sidebarTranslateX = slideAnim.interpolate({
    inputRange: [0, SIDEBAR_WIDTH],
    outputRange: [-SIDEBAR_WIDTH, 0],
  });

  const mainContentDimOpacity = slideAnim.interpolate({
    inputRange: [0, SIDEBAR_WIDTH],
    outputRange: [0, 0.4],
  });

  const items = useMemo(
    () => parseItems(days[getDateKey(selectedDay)] ?? ''),
    [days, selectedDay]
  );

  const insets = useSafeAreaInsets();

  const analyticsByDay = useMemo(() => {
    const rangeStart = firstDayOfUsage ?? today;
    const list = getDaysInRange(rangeStart, today).reverse();
    return list.map((day) => {
      const dayItems = parseItems(days[getDateKey(day)] ?? '');
      const spend = dayItems.reduce((sum, i) => sum + i.price, 0);
      return { day, spend };
    });
  }, [days, firstDayOfUsage, today]);

  const analyticsChartDays = useMemo(
    () => analyticsByDay.slice(-7),
    [analyticsByDay]
  );

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Animated.View
        style={[
          {
            position: 'absolute',
            top: 0,
            left: 0,
            bottom: 0,
            width: SIDEBAR_WIDTH,
            backgroundColor: '#fff',
            paddingTop: 60,
            paddingHorizontal: 20,
            zIndex: 0,
          },
          { transform: [{ translateX: sidebarTranslateX }] },
        ]}
      >
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 20 }}>
          Days
        </Text>
        {daysList.map((day) => {
          const selected = isSameDay(day, selectedDay);
          return (
            <TouchableOpacity
              key={day.getTime()}
              onPress={() => {
                setSelectedDay(day);
                closeSidebar();
              }}
              activeOpacity={0.6}
              style={{ marginBottom: 12 }}
            >
              <Text
                style={{
                  fontSize: 16,
                  textDecorationLine: selected ? 'underline' : 'none',
                }}
              >
                {formatDay(day)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </Animated.View>
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          {
            flex: 1,
            backgroundColor: '#fff',
            zIndex: 1,
          },
          { transform: [{ translateX: slideAnim }] },
        ]}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
        <Pressable
          style={{ flex: 1 }}
          onPress={() => sidebarOpen && closeSidebar()}
        >
          <Animated.View
            pointerEvents="box-none"
            style={[
              {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: '#000',
                zIndex: 10,
              },
              { opacity: mainContentDimOpacity },
            ]}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: 20,
              paddingTop: 60,
              paddingBottom: 8,
            }}
          >
            <TouchableOpacity
              onPress={() => (sidebarOpen ? closeSidebar() : openSidebar())}
              activeOpacity={0.6}
            >
              <IconSymbol name="list.dash" size={24} color="#000" />
            </TouchableOpacity>
            <View style={{ flex: 1 }} />
            <TouchableOpacity
              onPress={() => setAnalyticsModalVisible(true)}
              activeOpacity={0.6}
            >
              <IconSymbol name="chart.dots.scatter" size={24} color="#000" />
            </TouchableOpacity>
          </View>
          <Text
            style={{
              fontSize: 24,
              fontWeight: '600',
              padding: 20,
              paddingTop: 12,
            }}
          >
            {formatDay(selectedDay)}
          </Text>
          <View
            style={{
              flex: 1,
              justifyContent: 'space-between',
            }}
          >
            <View style={{ flex: 1, position: 'relative' }}>
            <TextInput
              style={{
                flex: 1,
                padding: 20,
                paddingRight: 48,
                paddingTop: 0,
                fontSize: 17,
                lineHeight: TEXT_LINE_HEIGHT,
                textAlignVertical: 'top',
              }}
              placeholder="Write your expenses..."
              placeholderTextColor="#999"
              multiline
              value={days[getDateKey(selectedDay)] ?? ''}
              onChangeText={(text) =>
                setDays((prev) => ({
                  ...prev,
                  [getDateKey(selectedDay)]: text,
                }))
              }
            />
            <View
              style={{
                position: 'absolute',
                top: 0,
                right: 24,
                pointerEvents: 'none',
              }}
            >
              {(days[getDateKey(selectedDay)] ?? '')
                .split('\n')
                .map((line, i) =>
                  parseLine(line) ? (
                    <Reanimated.View
                      key={i}
                      entering={FadeIn.duration(250)}
                      exiting={FadeOut.duration(200)}
                      style={{
                        position: 'absolute',
                        top: i * TEXT_LINE_HEIGHT,
                        left: 0,
                      }}
                    >
                      <IconSymbol
                        name="checkmark.circle"
                        size={20}
                        color="#34C759"
                      />
                    </Reanimated.View>
                  ) : null
                )}
            </View>
            </View>
            {items.length > 0 && (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingHorizontal: 20,
                  paddingVertical: 10,
                  paddingBottom: 10 + insets.bottom,
                  borderTopWidth: 1,
                  borderTopColor: '#eee',
                  backgroundColor: '#fff',
                }}
              >
                <Text style={{ fontSize: 15, fontWeight: '500' }}>
                  Spending:
                </Text>
                <Text style={{ fontSize: 15, fontWeight: '500' }}>
                  ${items.reduce((sum, i) => sum + i.price, 0).toFixed(2)}
                </Text>
              </View>
            )}
          </View>
        </Pressable>
        </KeyboardAvoidingView>
      </Animated.View>

      <Modal
        visible={analyticsModalVisible}
        animationType="slide"
        presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
        onRequestClose={() => setAnalyticsModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: 16 }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'center',
              alignItems: 'center',
              paddingHorizontal: 20,
              paddingBottom: 16,
              borderBottomWidth: 1,
              borderBottomColor: '#eee',
            }}
          >
            <Text style={{ fontSize: 20, fontWeight: '600' }}>Spending</Text>
          </View>
          <View
            style={{
              paddingHorizontal: 20,
              paddingTop: 24,
              paddingBottom: 16,
              borderBottomWidth: 1,
              borderBottomColor: '#eee',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                height: 100,
                gap: 4,
              }}
            >
              {analyticsChartDays.map(({ day, spend }) => {
                const maxSpend = Math.max(
                  ...analyticsChartDays.map((d) => d.spend),
                  1
                );
                const barHeight =
                  spend > 0 ? Math.max((spend / maxSpend) * 80, 8) : 0;
                const opacity =
                  spend > 0 ? 0.4 + (spend / maxSpend) * 0.6 : 0;
                return (
                  <View
                    key={day.getTime()}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={{
                        width: '100%',
                        maxWidth: 24,
                        height: barHeight,
                        backgroundColor: `rgba(0, 122, 255, ${opacity})`,
                        borderTopLeftRadius: 4,
                        borderTopRightRadius: 4,
                        alignSelf: 'center',
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 11,
                        color: '#666',
                        marginTop: 6,
                      }}
                      numberOfLines={1}
                    >
                      {day.toLocaleDateString('en-US', {
                        weekday: 'short',
                      })}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20 }}>
            {analyticsByDay.map(({ day, spend }) => (
              <View
                key={day.getTime()}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: '#eee',
                }}
              >
                <Text style={{ fontSize: 16 }}>{formatDay(day)}</Text>
                <Text style={{ fontSize: 16, fontWeight: '600' }}>
                  ${spend.toFixed(2)}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
