import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  cancelAnimation,
  interpolate,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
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
 * The pinch drives a continuous zoom value, so row heights track the fingers,
 * and each event is one pill that morphs along with it: dot → bar → chip →
 * detailed chip, its title and time fading in as there's room for them.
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

/** Viewport size from the last time the month was shown, so remounts lay out at full size at once. */
let lastViewportHeight = 0;
let lastViewportWidth = 0;
const CONTAINER_PAD = 2;
const CONTENT_INSET = 1.5;
const DOT = 6;
const DOT_GAP = 3;
const MAX_DOTS = 4;
const LEVELS = [0, 1, 2, 3];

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
  const { selectedDate, setSelectedDate, setView, getEventsForDate, monthZoom, setMonthZoom, goForward, goBack } =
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
  const { width: windowWidth } = useWindowDimensions();
  const [viewportWidth, setViewportWidth] = useState(lastViewportWidth || windowWidth - CONTAINER_PAD * 2);
  /** Width events get inside a day cell. */
  const pillWidth = viewportWidth / 7 - CONTENT_INSET * 2;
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

  // ---- Swipe sideways to change month, at any zoom ----
  // The month follows the finger; past the threshold it slides off, the store
  // moves to the next month, and the new one slides in from the other side.
  const slideX = useSharedValue(0);
  const widthSV = useSharedValue(viewportWidth);
  useEffect(() => {
    widthSV.value = viewportWidth;
  }, [viewportWidth, widthSV]);
  /** Direction of a swipe whose new month hasn't rendered yet (+1 next, -1 previous). */
  const pendingSlide = useRef(0);
  const changeMonth = useCallback(
    (dir: number) => {
      pendingSlide.current = dir;
      if (dir > 0) goForward();
      else goBack();
    },
    [goForward, goBack],
  );
  const monthKey = monthStart.getTime();
  useEffect(() => {
    const dir = pendingSlide.current;
    pendingSlide.current = 0;
    anchorRow.value = -1;
    scrollTo(scrollRef, 0, 0, false);
    if (!dir) return;
    // The new month rendered off screen (where the old one left); bring it in from the far side.
    slideX.value = dir * widthSV.value;
    slideX.value = withSpring(0, { damping: 30, stiffness: 300, overshootClamping: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-14, 14])
        .failOffsetY([-12, 12])
        .maxPointers(1)
        .onUpdate((e) => {
          slideX.value = e.translationX;
        })
        .onEnd((e) => {
          const w = widthSV.value;
          let dir = 0;
          if (e.translationX < -w * 0.22 || e.velocityX < -500) dir = 1;
          else if (e.translationX > w * 0.22 || e.velocityX > 500) dir = -1;
          // A flick back the other way cancels.
          if (dir === 1 && e.velocityX > 250) dir = 0;
          if (dir === -1 && e.velocityX < -250) dir = 0;
          if (dir === 0) {
            slideX.value = withSpring(0, { damping: 30, stiffness: 300, overshootClamping: true });
            return;
          }
          slideX.value = withTiming(-dir * w, { duration: 160 }, (finished) => {
            if (finished) scheduleOnRN(changeMonth, dir);
          });
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [changeMonth],
  );
  const gestures = useMemo(() => Gesture.Race(pinch, swipe), [pinch, swipe]);
  const slideStyle = useAnimatedStyle(() => {
    const w = Math.max(1, widthSV.value);
    return {
      transform: [{ translateX: slideX.value }],
      opacity: 1 - 0.5 * Math.min(1, Math.abs(slideX.value) / w),
    };
  });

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
    const { height: h, width: w } = e.nativeEvent.layout;
    lastViewportHeight = h;
    lastViewportWidth = w;
    setViewportHeight(h);
    setViewportWidth(w);
  };

  /** How many events each level has room for in a cell (the rest become "+N"). */
  const shownPerLevel = (count: number): number[] => [
    Math.min(MAX_DOTS, count),
    fitCount(levelHeight(1, fill) - HEADER_H - CELL_BOTTOM, BAR_H + BAR_GAP, count),
    fitCount(levelHeight(2, fill) - HEADER_H - CELL_BOTTOM, CHIP_H + CHIP_GAP, count),
    count,
  ];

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

      <GestureDetector gesture={gestures}>
        <View
          style={[styles.viewport, !viewportHeight && styles.hidden]}
          onLayout={onViewportLayout}
          collapsable={false}
        >
          <Animated.View style={[styles.viewport, slideStyle]}>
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
                          <View
                            style={[styles.cellContent, { opacity: inMonth ? 1 : 0.5 }]}
                            pointerEvents="none"
                            {...decorative}
                          >
                            <MonthEvents
                              events={events}
                              z={z}
                              width={pillWidth}
                              shown={shownPerLevel(events.length)}
                              level={level}
                              textColor={theme.colors.text}
                              mutedColor={theme.colors.textSecondary}
                            />
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </WeekRow>
              ))}
            </Animated.ScrollView>
          </Animated.View>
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

interface MonthEventsProps {
  events: CalendarEvent[];
  z: SharedValue<number>;
  width: number;
  /** Events with room at each zoom level. */
  shown: number[];
  level: Zoom;
  textColor: string;
  mutedColor: string;
}

/** A cell's events as pills that morph with the zoom, plus the "+N" overflow for each level. */
function MonthEvents({ events, z, width, shown, level, textColor, mutedColor }: MonthEventsProps) {
  return (
    <>
      {events.map((e, i) => (
        <MorphPill
          key={`${e.id}-${i}`}
          event={e}
          index={i}
          z={z}
          width={width}
          shown={shown}
          level={level}
          textColor={textColor}
          mutedColor={mutedColor}
        />
      ))}
      {[1, 2].map((l) =>
        events.length > shown[l] ? (
          <MoreLabel
            key={l}
            z={z}
            level={l}
            top={shown[l] * (l === 1 ? BAR_H + BAR_GAP : CHIP_H + CHIP_GAP)}
            count={events.length - shown[l]}
            color={mutedColor}
          />
        ) : null,
      )}
    </>
  );
}

function MorphPill({
  event,
  index: i,
  z,
  width,
  shown,
  level,
  textColor,
  mutedColor,
}: Omit<MonthEventsProps, 'events'> & { event: CalendarEvent; index: number }) {
  const [n0, n1, n2] = shown;
  const habit = !!event.isHabit;
  const animated = useAnimatedStyle(() => {
    const zz = Math.max(0, Math.min(MONTH_ZOOM_MAX, z.value));
    const dotsW = n0 * DOT + (n0 - 1) * DOT_GAP;
    const dotX = i < n0 ? (width - dotsW) / 2 + i * (DOT + DOT_GAP) : (width - DOT) / 2;
    const at = (values: number[]) => interpolate(zz, LEVELS, values, Extrapolation.CLAMP);
    return {
      width: at([DOT, width, width, width]),
      height: at([DOT, BAR_H, CHIP_H, DETAIL_H]),
      borderRadius: at([DOT / 2, BAR_H / 2, 5, 5]),
      opacity: at([i < n0 ? 1 : 0, i < n1 ? 1 : 0, i < n2 ? 1 : 0, 1]),
      transform: [
        { translateX: at([dotX, 0, 0, 0]) },
        {
          translateY: at([
            2,
            i * (BAR_H + BAR_GAP),
            i * (CHIP_H + CHIP_GAP),
            i * (DETAIL_H + CHIP_GAP),
          ]),
        },
      ],
    };
  }, [i, n0, n1, n2, width]);
  // Solid dot → strong bar → tinted chip.
  const fillStyle = useAnimatedStyle(
    () => ({
      opacity: interpolate(z.value, [0, 1, 2], [1, 0.67, habit ? 0.13 : 0.2], Extrapolation.CLAMP),
    }),
    [habit],
  );
  const titleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(z.value, [1.35, 1.95], [0, 1], Extrapolation.CLAMP),
  }));
  const timeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(z.value, [2.4, 2.95], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View style={[styles.pill, animated]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: event.color }, fillStyle]} />
      {/* Fixed width so the text doesn't re-wrap every frame; the pill clips it */}
      <View style={[styles.pillText, { width }]}>
        <Animated.Text
          style={[styles.chipTitle, { color: textColor }, titleStyle]}
          numberOfLines={level >= 3 ? 2 : 1}
          maxFontSizeMultiplier={1.2}
        >
          {event.title}
        </Animated.Text>
        {!event.allDay && (
          <Animated.Text
            style={[styles.chipTime, { color: mutedColor }, timeStyle]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {format(new Date(event.startTime), 'HH:mm')}
          </Animated.Text>
        )}
      </View>
    </Animated.View>
  );
}

function MoreLabel({
  z,
  level,
  top,
  count,
  color,
}: {
  z: SharedValue<number>;
  level: number;
  top: number;
  count: number;
  color: string;
}) {
  const style = useAnimatedStyle(
    () => ({
      opacity: interpolate(z.value, [level - 0.5, level, level + 0.5], [0, 1, 0], Extrapolation.CLAMP),
    }),
    [level],
  );
  return (
    <Animated.Text style={[styles.more, { top, color }, style]} numberOfLines={1}>
      +{count}
    </Animated.Text>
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
  pill: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
  },
  pillText: {
    paddingHorizontal: 3,
    paddingTop: 2.5,
  },
  chipTitle: {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: '600',
  },
  chipTime: {
    fontSize: 10,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  more: {
    position: 'absolute',
    left: 0,
    right: 0,
    fontSize: 10,
    lineHeight: MORE_H,
    textAlign: 'center',
  },
});
