import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  cancelAnimation,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  addDays, format, isSameMonth, isSameDay, isToday,
} from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { MONTH_ZOOM_MAX, useCalendarStore } from '@/stores/calendarStore';
import { useHabitStore } from '@/stores/habitStore';
import { generateHabitEventsForDate } from '@/lib/habitHelpers';
import { decorative } from '@/lib/accessibility';
import { useTabBarClearance } from '@/components/navigation/FloatingTabBar';
import type { CalendarEvent } from '@/types';

const DAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * Zoom levels, like the iOS Calendar month view:
 *   0 — the month fills the screen, events are coloured dots
 *   1 — taller rows, events are thin colour bars
 *   2 — events are chips with their titles
 *   3 — rows grow to fit every event, with start times
 *
 * The pinch drives a continuous zoom value, so row heights track the fingers;
 * what's drawn inside the cells cross-fades as the zoom passes each level.
 */
type Zoom = 0 | 1 | 2 | 3;

/** How much the pinch has to scale to move one whole zoom level. */
const PINCH_STEP = 1.45;
/** Row height relative to the "fill the screen" height, and its floor, per level. */
const ROW_SCALE = [1, 1.4, 1.9, 2.4];
const ROW_MIN = [56, 96, 132, 170];

const CIRCLE = 34;
const CELL_TOP = 6;
/** Space taken by the day number before any events. */
const HEADER_H = CELL_TOP + CIRCLE + 4;

const BAR_H = 5;
const BAR_GAP = 3;
const CHIP_H = 18;
const CHIP_GAP = 3;
/** Zoom 3 chips: two title lines and a time line. */
const DETAIL_H = 44;
const MORE_H = 14;
const CELL_BOTTOM = 6;

/** Viewport height from the last time the month was shown, so remounts lay out at full size at once. */
let lastViewportHeight = 0;

/** How many of `total` items fit in `space`, leaving room for a "+N" line if they don't all fit. */
function fitCount(space: number, itemHeight: number, total: number) {
  if (total * itemHeight <= space) return total;
  return Math.max(0, Math.floor((space - MORE_H) / itemHeight));
}

function sortEvents(events: CalendarEvent[]) {
  return events.sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
  });
}

function levelHeight(level: number, fill: number) {
  'worklet';
  return Math.max(ROW_MIN[level], fill * ROW_SCALE[level]);
}

/** Height of a week row at continuous zoom `z`; `extra` is what that row needs beyond the zoom-3 height. */
function rowHeightAt(z: number, fill: number, extra: number) {
  'worklet';
  const lo = Math.max(0, Math.min(MONTH_ZOOM_MAX, Math.floor(z)));
  const hi = Math.min(MONTH_ZOOM_MAX, lo + 1);
  const t = Math.max(0, Math.min(1, z - lo));
  const h = levelHeight(lo, fill) + (levelHeight(hi, fill) - levelHeight(lo, fill)) * t;
  return h + extra * Math.max(0, Math.min(1, z - 2));
}

interface MonthViewProps {
  onDayPress?: (date: Date) => void;
}

export default function MonthView({ onDayPress }: MonthViewProps) {
  const { theme } = useThemeStore();
  const tabClearance = useTabBarClearance();
  const { selectedDate, setSelectedDate, setView, getEventsForDate, monthZoom, setMonthZoom } =
    useCalendarStore();
  const { getActiveHabits } = useHabitStore();
  const activeHabits = getActiveHabits();
  const storedZoom = Math.max(0, Math.min(MONTH_ZOOM_MAX, monthZoom)) as Zoom;
  /** The level whose content is drawn; follows the pinch as it passes each midpoint. */
  const [level, setLevel] = useState<Zoom>(storedZoom);

  const monthStart = startOfMonth(selectedDate);
  const rows = useMemo(() => {
    const calStart = startOfWeek(monthStart, { weekStartsOn: 1 });
    const calEnd = endOfWeek(endOfMonth(monthStart), { weekStartsOn: 1 });
    const out: Date[][] = [];
    let day = calStart;
    while (day <= calEnd) {
      const week: Date[] = [];
      for (let i = 0; i < 7; i++) {
        week.push(day);
        day = addDays(day, 1);
      }
      out.push(week);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthStart.getTime()]);

  const eventsByRow = rows.map((week) =>
    week.map((d) =>
      sortEvents([...getEventsForDate(d), ...generateHabitEventsForDate(activeHabits, d)]),
    ),
  );

  // ---- Sizing: at zoom 0 the weeks share the visible height exactly ----
  const [viewportHeight, setViewportHeight] = useState(lastViewportHeight);
  const visibleHeight = Math.max(0, viewportHeight - tabClearance);
  const fill = viewportHeight ? visibleHeight / rows.length : ROW_MIN[0];
  // At zoom 3 a busy week grows to fit its busiest day.
  const extras = eventsByRow.map((week) => {
    const busiest = Math.max(0, ...week.map((events) => events.length));
    const needed = HEADER_H + busiest * (DETAIL_H + CHIP_GAP) + CELL_BOTTOM;
    return Math.max(0, needed - levelHeight(3, fill));
  });

  const z = useSharedValue<number>(storedZoom);
  const fillSV = useSharedValue(fill);
  const extrasSV = useSharedValue<number[]>(extras);
  const viewportSV = useSharedValue(viewportHeight);
  const scrollY = useSharedValue(0);
  const levelSV = useSharedValue<number>(storedZoom);
  /** The level z is at or heading to. */
  const zTarget = useSharedValue<number>(storedZoom);
  // The stored zoom can arrive after mount (persisted state hydrating): jump to it.
  useEffect(() => {
    if (zTarget.value === storedZoom) return;
    zTarget.value = storedZoom;
    cancelAnimation(z);
    z.value = storedZoom;
    levelSV.value = storedZoom;
    setLevel(storedZoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedZoom]);
  const extrasKey = extras.join(',');
  useEffect(() => {
    fillSV.value = fill;
    viewportSV.value = viewportHeight;
    extrasSV.value = extras;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill, viewportHeight, extrasKey]);

  // ---- Pinch: zoom tracks the fingers; the point under them stays put ----
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const pinchBase = useSharedValue(0);
  const anchorRow = useSharedValue(-1);
  const anchorFraction = useSharedValue(0);
  const focalY = useSharedValue(0);

  const commitZoom = useCallback((next: number) => setMonthZoom(next), [setMonthZoom]);
  const showLevel = useCallback((next: number) => setLevel(next as Zoom), []);

  // Keep the anchored point under the fingers whenever the zoom moves (during
  // the pinch and while it settles on a level).
  useAnimatedReaction(
    () => z.value,
    (zoom) => {
      if (anchorRow.value < 0) return;
      const ex = extrasSV.value;
      let top = 0;
      let total = 0;
      for (let i = 0; i < ex.length; i++) {
        const h = rowHeightAt(zoom, fillSV.value, ex[i]);
        if (i < anchorRow.value) top += h;
        total += h;
      }
      const h = rowHeightAt(zoom, fillSV.value, ex[anchorRow.value] ?? 0);
      const maxY = Math.max(0, total + tabClearance - viewportSV.value);
      const y = Math.max(0, Math.min(maxY, top + anchorFraction.value * h - focalY.value));
      scrollTo(scrollRef, 0, y, false);

      const rounded = Math.round(zoom);
      if (rounded !== levelSV.value) {
        levelSV.value = rounded;
        scheduleOnRN(showLevel, rounded);
      }
    },
    [tabClearance],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((e) => {
          cancelAnimation(z);
          pinchBase.value = z.value;
          focalY.value = e.focalY;
          // Which row (and how far into it) is under the fingers right now.
          const contentY = scrollY.value + e.focalY;
          const ex = extrasSV.value;
          let top = 0;
          let row = ex.length - 1;
          let fraction = 1;
          for (let i = 0; i < ex.length; i++) {
            const h = rowHeightAt(z.value, fillSV.value, ex[i]);
            if (contentY < top + h) {
              row = i;
              fraction = Math.max(0, (contentY - top) / h);
              break;
            }
            top += h;
          }
          anchorRow.value = row;
          anchorFraction.value = fraction;
        })
        .onUpdate((e) => {
          focalY.value = e.focalY;
          const raw = pinchBase.value + Math.log(e.scale) / Math.log(PINCH_STEP);
          // A little give past either end, so it feels elastic rather than stuck.
          z.value = raw < 0
            ? Math.max(-0.15, raw * 0.3)
            : raw > MONTH_ZOOM_MAX
            ? Math.min(MONTH_ZOOM_MAX + 0.15, MONTH_ZOOM_MAX + (raw - MONTH_ZOOM_MAX) * 0.3)
            : raw;
        })
        .onEnd((e) => {
          let target = Math.round(z.value);
          // A quick flick of the fingers carries on to the next level.
          if (e.velocity > 0.6) target = Math.ceil(z.value - 0.1);
          if (e.velocity < -0.6) target = Math.floor(z.value + 0.1);
          target = Math.max(0, Math.min(MONTH_ZOOM_MAX, target));
          zTarget.value = target;
          z.value = withTiming(target, { duration: 220 }, (finished) => {
            if (finished) anchorRow.value = -1;
          });
          scheduleOnRN(commitZoom, target);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commitZoom],
  );

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
    onBeginDrag: () => {
      anchorRow.value = -1;
    },
  });

  const handleDayPress = (d: Date) => {
    setSelectedDate(d);
    if (onDayPress) {
      onDayPress(d);
    } else {
      setView('day');
    }
  };

  const onViewportLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    lastViewportHeight = h;
    setViewportHeight(h);
  };

  /** Height the content of `level` is laid out for (its settled row height). */
  const contentSpace = levelHeight(level, fill) - HEADER_H - CELL_BOTTOM;

  const renderEvents = (events: CalendarEvent[]) => {
    if (level === 0) {
      return (
        <View style={styles.dotRow}>
          {events.slice(0, 4).map((e, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: e.color }]} />
          ))}
        </View>
      );
    }

    const more = (shown: number) =>
      events.length > shown ? (
        <Text style={[styles.more, { color: theme.colors.textSecondary }]} numberOfLines={1}>
          +{events.length - shown}
        </Text>
      ) : null;

    if (level === 1) {
      const shown = fitCount(contentSpace, BAR_H + BAR_GAP, events.length);
      return (
        <View style={{ gap: BAR_GAP }}>
          {events.slice(0, shown).map((e, i) => (
            <View key={i} style={[styles.bar, { backgroundColor: e.color + 'AA' }]} />
          ))}
          {more(shown)}
        </View>
      );
    }

    const shown = level === 2 ? fitCount(contentSpace, CHIP_H + CHIP_GAP, events.length) : events.length;
    return (
      <View style={{ gap: CHIP_GAP }}>
        {events.slice(0, shown).map((e, i) => (
          <View
            key={i}
            style={[
              level === 2 ? styles.chip : styles.chipDetailed,
              { backgroundColor: e.color + (e.isHabit ? '22' : '33') },
            ]}
          >
            <Text
              style={[styles.chipTitle, { color: theme.colors.text }]}
              numberOfLines={level === 2 ? 1 : 2}
              maxFontSizeMultiplier={1.2}
            >
              {e.title}
            </Text>
            {level === 3 && !e.allDay && (
              <Text
                style={[styles.chipTime, { color: theme.colors.textSecondary }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {format(new Date(e.startTime), 'HH:mm')}
              </Text>
            )}
          </View>
        ))}
        {more(shown)}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Weekday initials — visual only; each day's label carries its weekday */}
      <View style={styles.weekRow} {...decorative}>
        {DAY_INITIALS.map((name, i) => (
          <View key={i} style={styles.headerCell}>
            <Text style={[styles.headerText, { color: theme.colors.textSecondary }]}>{name}</Text>
          </View>
        ))}
      </View>

      <GestureDetector gesture={pinch}>
        <View
          style={[styles.viewport, !viewportHeight && styles.hidden]}
          onLayout={onViewportLayout}
          collapsable={false}
        >
          <LayoutAnimationConfig skipEntering>
            <Animated.ScrollView
              ref={scrollRef}
              onScroll={onScroll}
              scrollEventThrottle={16}
              scrollEnabled={level > 0}
              contentContainerStyle={{ paddingBottom: tabClearance }}
              showsVerticalScrollIndicator={false}
            >
              {rows.map((week, rowIdx) => (
                <WeekRow
                  key={rowIdx}
                  z={z}
                  fill={fillSV}
                  extra={extras[rowIdx]}
                  borderColor={theme.colors.border}
                >
                  {week.map((d, colIdx) => {
                    const inMonth = isSameMonth(d, monthStart);
                    const today = isToday(d);
                    const selected = isSameDay(d, selectedDate);
                    const events = eventsByRow[rowIdx][colIdx];
                    const label = [
                      format(d, 'EEEE d MMMM'),
                      today ? 'today' : null,
                      selected ? 'selected' : null,
                      events.length > 0
                        ? `${events.length} ${events.length === 1 ? 'event' : 'events'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ');

                    return (
                      <Pressable
                        key={d.toISOString()}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityHint="Opens this day"
                        onPress={() => handleDayPress(d)}
                        style={({ pressed }) => [styles.dayCell, pressed && { opacity: 0.6 }]}
                      >
                        <DayNumber z={z}>
                          <View
                            style={[
                              styles.dayCircle,
                              today && { backgroundColor: theme.colors.primary },
                              selected &&
                                !today && {
                                  backgroundColor: theme.colors.primaryLight,
                                  borderWidth: 1.5,
                                  borderColor: theme.colors.primary,
                                },
                            ]}
                          >
                            <Text
                              style={[
                                styles.dayNumber,
                                {
                                  color: today
                                    ? theme.colors.onPrimary
                                    : inMonth
                                    ? theme.colors.text
                                    : theme.colors.textTertiary,
                                  fontWeight: today || selected ? '700' : '500',
                                },
                              ]}
                            >
                              {format(d, 'd')}
                            </Text>
                          </View>
                        </DayNumber>

                        {events.length > 0 && (
                          // Keyed by level so the old density fades out over the new one.
                          <Animated.View
                            key={level}
                            entering={FadeIn.duration(180)}
                            exiting={FadeOut.duration(120)}
                            style={[styles.cellContent, { opacity: inMonth ? 1 : 0.5 }]}
                            {...decorative}
                          >
                            {renderEvents(events)}
                          </Animated.View>
                        )}
                      </Pressable>
                    );
                  })}
                </WeekRow>
              ))}
            </Animated.ScrollView>
          </LayoutAnimationConfig>
        </View>
      </GestureDetector>
    </View>
  );
}

function WeekRow({
  z,
  fill,
  extra,
  borderColor,
  children,
}: {
  z: SharedValue<number>;
  fill: SharedValue<number>;
  extra: number;
  borderColor: string;
  children: React.ReactNode;
}) {
  const style = useAnimatedStyle(
    () => ({ height: rowHeightAt(z.value, fill.value, extra) }),
    [extra],
  );
  return (
    <Animated.View style={[styles.weekRow, styles.weekDivider, { borderTopColor: borderColor }, style]}>
      {children}
    </Animated.View>
  );
}

/** The day number shrinks a touch as the month zooms in, leaving more room for events. */
function DayNumber({ z, children }: { z: SharedValue<number>; children: React.ReactNode }) {
  const style = useAnimatedStyle(() => {
    const t = Math.max(0, Math.min(1, z.value));
    return { transform: [{ scale: 1 - 0.12 * t }] };
  });
  return <Animated.View style={style}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 2,
  },
  viewport: {
    flex: 1,
  },
  hidden: {
    // Until the viewport is measured the rows don't know their height; don't show a wrong first frame.
    opacity: 0,
  },
  weekRow: {
    flexDirection: 'row',
  },
  weekDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  headerCell: {
    flex: 1,
    alignItems: 'center',
    paddingBottom: 8,
  },
  headerText: {
    fontSize: 11,
    fontWeight: '500',
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    paddingTop: CELL_TOP,
    paddingHorizontal: 1.5,
    overflow: 'hidden',
  },
  dayCircle: {
    width: CIRCLE,
    height: CIRCLE,
    borderRadius: CIRCLE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  dayNumber: {
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  cellContent: {
    // Absolute, so an outgoing density can fade out on top of the incoming one.
    position: 'absolute',
    top: HEADER_H,
    left: 1.5,
    right: 1.5,
    bottom: 0,
  },
  dotRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 3,
    marginTop: 2,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  bar: {
    height: BAR_H,
    borderRadius: BAR_H / 2,
  },
  chip: {
    height: CHIP_H,
    borderRadius: 5,
    paddingHorizontal: 3,
    justifyContent: 'center',
  },
  chipDetailed: {
    height: DETAIL_H,
    overflow: 'hidden',
    borderRadius: 5,
    paddingHorizontal: 3,
    paddingVertical: 3,
  },
  chipTitle: {
    fontSize: 11,
    fontWeight: '600',
  },
  chipTime: {
    fontSize: 10,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  more: {
    fontSize: 10,
    lineHeight: MORE_H,
    textAlign: 'center',
  },
});
