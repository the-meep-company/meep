import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { addDays, differenceInCalendarDays, differenceInMinutes, endOfDay, format, isToday, startOfDay } from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useTabBarClearance } from '@/components/navigation/FloatingTabBar';
import { decorative } from '@/lib/accessibility';
import type { CalendarEvent } from '@/types';

/**
 * A time grid whose day columns slide sideways under a finger, like the iOS
 * Calendar day and week views: the hour gutter stays put, one vertical scroll is
 * shared by every column, and the day headers and all-day strip slide with the
 * grid. Optionally a pinch changes how many days are visible, continuously.
 *
 * Columns are laid out on one long strip (column i sits at i × column width) and
 * the strip is translated, so when a swipe settles and React moves the window of
 * rendered days, nothing on screen moves.
 */

const EPOCH = new Date(2000, 0, 3); // a Monday
const dayIndex = (d: Date) => differenceInCalendarDays(d, EPOCH);
const dayAt = (i: number) => addDays(EPOCH, i);

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const SPRING = { damping: 32, stiffness: 320, mass: 1, overshootClamping: true };
/** Fraction of a page the finger must drag before release commits to the next page. */
const COMMIT_FRACTION = 0.22;
/** Flick speed (points/s) that commits regardless of distance. */
const FLICK_VELOCITY = 450;
/** Hold this long on the grid to start placing a new event. */
const HOLD_MS = 320;
/** New events snap to quarter hours and default to an hour long. */
const SNAP_MIN = 15;
const NEW_EVENT_MIN = 60;

const formatClock = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export const hourName = (hour: number) =>
  hour === 0 ? '12 AM' : hour < 12 ? `${hour} AM` : hour === 12 ? '12 PM' : `${hour - 12} PM`;

interface TimeGridProps {
  /** First visible day. */
  startDate: Date;
  /** Days visible side by side at rest. */
  visibleDays: number;
  /** Days moved by one swipe. */
  stepDays: number;
  /** Called once a swipe commits, with the signed number of days moved. */
  onSwipe: (deltaDays: number) => void;
  /** When set, pinching changes the visible day count between these two values. */
  pinchRange?: [number, number];
  onVisibleDaysChange?: (days: number) => void;

  hourHeight: number;
  gutterWidth: number;
  hourLabelStyle?: object;
  /** The midnight label sits at the very top edge; some layouts hide it. */
  showMidnightLabel?: boolean;

  eventsForDay: (day: Date) => CalendarEvent[];
  renderHeader: (day: Date) => ReactNode;
  headerHeight: number;
  /** Day view: the headers only appear as a second column slides in. */
  collapseHeaderAtOneDay?: boolean;
  renderAllDayEvent: (event: CalendarEvent, day: Date) => ReactNode;
  allDayChipHeight: number;
  allDayMaxVisible: number;
  allDayLabelStyle?: object;
  renderEvent: (event: CalendarEvent, day: Date, style: ViewStyle) => ReactNode;
  onTimeSlotPress?: (date: Date) => void;
}

const ALL_DAY_GAP = 2;

export default function TimeGrid(props: TimeGridProps) {
  const {
    startDate, visibleDays, stepDays, onSwipe, pinchRange, onVisibleDaysChange,
    hourHeight, gutterWidth, eventsForDay, renderHeader, headerHeight,
    collapseHeaderAtOneDay, renderAllDayEvent, allDayChipHeight, allDayMaxVisible,
    renderEvent, onTimeSlotPress,
  } = props;
  const { theme } = useThemeStore();
  const tabClearance = useTabBarClearance();
  const { width: windowWidth } = useWindowDimensions();

  const startIdx = dayIndex(startDate);
  // Keep strip offsets small by measuring from the day the grid mounted on.
  const base = useRef(startIdx).current;
  const rel = startIdx - base;

  // ---- Shared animation state (all in column units except gridWidth) ----
  const gridWidth = useSharedValue(windowWidth - gutterWidth);
  const visible = useSharedValue(visibleDays);
  /** Column index (relative to base) at the left edge; fractional mid-swipe. */
  const pos = useSharedValue(rel);
  /** Where pos is heading — the start the store will hold once a swipe lands. */
  const committed = useSharedValue(rel);
  const committedVisible = useSharedValue(visibleDays);
  const dragStart = useSharedValue(0);
  const pinchStart = useSharedValue(visibleDays);

  // External navigation (chevrons, today, tapping a day): follow along. A one-page
  // step slides, since both pages are still rendered; anything further jumps.
  useEffect(() => {
    if (committed.value === rel) return;
    const distance = Math.abs(committed.value - rel);
    committed.value = rel;
    if (distance <= stepDays) {
      pos.value = withSpring(rel, SPRING);
    } else {
      cancelAnimation(pos);
      pos.value = rel;
    }
  }, [rel, stepDays, committed, pos]);

  useEffect(() => {
    if (committedVisible.value === visibleDays) return;
    committedVisible.value = visibleDays;
    visible.value = withSpring(visibleDays, SPRING);
  }, [visibleDays, committedVisible, visible]);

  // ---- Press and hold on the grid to place a new event ----
  // A box appears under the finger, follows it (snapping to quarter hours and
  // across days), and letting go opens the new-event form at that time.
  const ghostCol = useSharedValue(0);
  const ghostMin = useSharedValue(0);
  const ghostShown = useSharedValue(0);
  const ghostTop = useSharedValue(0);
  const [ghostLabel, setGhostLabel] = useState('');
  const [scrollLocked, setScrollLocked] = useState(false);

  const onHoldStart = useCallback(() => {
    setScrollLocked(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, []);
  const onHoldMove = useCallback((minutes: number) => {
    setGhostLabel(formatClock(minutes));
    Haptics.selectionAsync().catch(() => {});
  }, []);
  // Parents pass a fresh handler each render; read it through a ref so the gestures stay stable.
  const onTimeSlotPressRef = useRef(onTimeSlotPress);
  onTimeSlotPressRef.current = onTimeSlotPress;
  const onHoldEnd = useCallback(
    (col: number, minutes: number, commit: boolean) => {
      setScrollLocked(false);
      if (!commit || !onTimeSlotPressRef.current) return;
      const d = dayAt(base + col);
      d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
      onTimeSlotPressRef.current(d);
    },
    [base],
  );

  const holdGesture = useMemo(() => {
    const place = (x: number, y: number) => {
      'worklet';
      const colW = gridWidth.value / visible.value;
      const col = Math.floor(pos.value + x / colW);
      // Centre the hour-long box on the finger, snapped to the quarter hour.
      const raw = (y / hourHeight) * 60 - NEW_EVENT_MIN / 2;
      const minutes = Math.max(
        0,
        Math.min(24 * 60 - NEW_EVENT_MIN, Math.round(raw / SNAP_MIN) * SNAP_MIN),
      );
      const changed = col !== ghostCol.value || minutes !== ghostMin.value;
      ghostCol.value = col;
      ghostMin.value = minutes;
      const top = (minutes / 60) * hourHeight;
      // Appear right under the finger, then glide between quarter hours.
      if (ghostShown.value < 0.01) ghostTop.value = top;
      else if (changed) ghostTop.value = withSpring(top, { damping: 26, stiffness: 420 });
      return changed;
    };
    return Gesture.Pan()
      .enabled(!!onTimeSlotPress)
      .activateAfterLongPress(HOLD_MS)
      .onStart((e) => {
        cancelAnimation(ghostShown);
        ghostShown.value = 0;
        place(e.x, e.y);
        ghostShown.value = withSpring(1, { damping: 18, stiffness: 260 });
        scheduleOnRN(onHoldStart);
        scheduleOnRN(onHoldMove, ghostMin.value);
      })
      .onUpdate((e) => {
        if (place(e.x, e.y)) scheduleOnRN(onHoldMove, ghostMin.value);
      })
      .onEnd(() => {
        scheduleOnRN(onHoldEnd, ghostCol.value, ghostMin.value, true);
      })
      .onFinalize((_e, success) => {
        ghostShown.value = withTiming(0, { duration: success ? 260 : 150 });
        if (!success) scheduleOnRN(onHoldEnd, ghostCol.value, ghostMin.value, false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hourHeight, onHoldStart, onHoldMove, onHoldEnd, !!onTimeSlotPress]);

  const ghostStyle = useAnimatedStyle(() => {
    const colW = gridWidth.value / visible.value;
    return {
      left: ghostCol.value * colW + 2,
      width: colW - 5,
      top: ghostTop.value,
      height: (NEW_EVENT_MIN / 60) * hourHeight,
      opacity: ghostShown.value,
      transform: [{ scale: 0.92 + 0.08 * ghostShown.value }],
    };
  });

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-14, 14])
      .maxPointers(1)
      .requireExternalGestureToFail(holdGesture)
      .onStart(() => {
        cancelAnimation(pos);
        dragStart.value = pos.value;
      })
      .onUpdate((e) => {
        const colW = gridWidth.value / visible.value;
        pos.value = dragStart.value - e.translationX / colW;
      })
      .onEnd((e) => {
        const colW = gridWidth.value / visible.value;
        const moved = (pos.value - committed.value) * colW; // points, + = forward
        const pageW = stepDays * colW;
        let delta = 0;
        if (-e.velocityX > FLICK_VELOCITY || moved > pageW * COMMIT_FRACTION) delta = stepDays;
        else if (e.velocityX > FLICK_VELOCITY || moved < -pageW * COMMIT_FRACTION) delta = -stepDays;
        // A flick against the drag direction cancels it.
        if (delta > 0 && e.velocityX > FLICK_VELOCITY / 2) delta = 0;
        if (delta < 0 && -e.velocityX > FLICK_VELOCITY / 2) delta = 0;
        const target = committed.value + delta;
        committed.value = target;
        pos.value = withSpring(target, { ...SPRING, velocity: -e.velocityX / colW });
        if (delta !== 0) scheduleOnRN(onSwipe, delta);
      });

    if (!pinchRange) return pan;
    const [minDays, maxDays] = pinchRange;
    const pinch = Gesture.Pinch()
      .onStart(() => {
        cancelAnimation(visible);
        pinchStart.value = visible.value;
      })
      .onUpdate((e) => {
        // Spreading the fingers zooms in, i.e. fewer, wider days. Give a little
        // resistance past either end so it feels elastic rather than stuck.
        const raw = pinchStart.value / e.scale;
        const lo = minDays - 0.12;
        const hi = maxDays + 0.12;
        visible.value = raw < minDays
          ? Math.max(lo, minDays - (minDays - raw) * 0.3)
          : raw > maxDays
          ? Math.min(hi, maxDays + (raw - maxDays) * 0.3)
          : raw;
      })
      .onEnd((e) => {
        let target = visible.value > (minDays + maxDays) / 2 ? maxDays : minDays;
        // A quick pinch counts even if it was short.
        if (e.velocity < -0.4) target = maxDays;
        if (e.velocity > 0.4) target = minDays;
        visible.value = withSpring(target, SPRING);
        if (target !== committedVisible.value) {
          committedVisible.value = target;
          if (onVisibleDaysChange) scheduleOnRN(onVisibleDaysChange, target);
        }
      });
    return Gesture.Race(pinch, pan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepDays, onSwipe, onVisibleDaysChange, pinchRange?.[0], pinchRange?.[1], holdGesture]);

  // ---- Which days to render: the visible page plus one page either side ----
  const maxVisible = Math.max(visibleDays, pinchRange?.[1] ?? 0);
  const days = useMemo(() => {
    const out: { idx: number; date: Date }[] = [];
    for (let i = startIdx - stepDays; i < startIdx + maxVisible + stepDays; i++) {
      out.push({ idx: i - base, date: dayAt(i) });
    }
    return out;
  }, [startIdx, stepDays, maxVisible, base]);

  const eventsByDay = days.map(({ date }) => eventsForDay(date));
  const allDayByDay = eventsByDay.map((events) => events.filter((e) => e.allDay));
  const timedByDay = eventsByDay.map((events) => events.filter((e) => !e.allDay));

  // The all-day strip fits the busiest visible day, and eases between heights.
  const visibleAllDay = days
    .map((d, i) => (d.idx >= rel && d.idx < rel + visibleDays ? allDayByDay[i].length : 0));
  const allDayRows = Math.min(allDayMaxVisible, Math.max(0, ...visibleAllDay));
  const allDayHeight = allDayRows > 0 ? allDayRows * (allDayChipHeight + ALL_DAY_GAP) + 4 : 0;
  const allDayStyle = useAnimatedStyle(
    () => ({ height: withTiming(allDayHeight, { duration: 200 }) }),
    [allDayHeight],
  );

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (-pos.value * gridWidth.value) / visible.value }],
  }));
  const headerStyle = useAnimatedStyle(() => {
    if (!collapseHeaderAtOneDay) return { height: headerHeight, opacity: 1 };
    const t = Math.min(1, Math.max(0, visible.value - 1));
    return { height: headerHeight * t, opacity: t };
  });

  const onGridLayout = (e: LayoutChangeEvent) => {
    gridWidth.value = e.nativeEvent.layout.width;
  };

  const eventStyle = (event: CalendarEvent, day: Date): ViewStyle => {
    const dayStart = startOfDay(day);
    const start = new Date(event.startTime);
    const end = new Date(event.endTime);
    const startMin = Math.max(0, differenceInMinutes(start, dayStart));
    const endMin = Math.min(24 * 60, differenceInMinutes(end > endOfDay(day) ? endOfDay(day) : end, dayStart));
    return {
      position: 'absolute',
      top: (startMin / 60) * hourHeight,
      height: Math.max(((endMin - startMin) / 60) * hourHeight, 18),
      left: 1,
      right: 2,
    };
  };

  const gridHeight = 24 * hourHeight;

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.container} collapsable={false}>
        {/* Day headers */}
        <Animated.View
          style={[styles.row, headerStyle, { borderBottomColor: theme.colors.border }, styles.headerRow]}
        >
          <View style={{ width: gutterWidth }} />
          <View style={styles.clip}>
            <Animated.View style={[styles.strip, stripStyle]}>
              {days.map(({ idx, date }) => (
                <Column key={idx} idx={idx} gridWidth={gridWidth} visible={visible} >
                  {renderHeader(date)}
                </Column>
              ))}
            </Animated.View>
          </View>
        </Animated.View>

        {/* All-day strip */}
        <Animated.View
          style={[
            styles.row,
            allDayStyle,
            allDayHeight > 0 && { borderBottomWidth: StyleSheet.hairlineWidth },
            { borderBottomColor: theme.colors.border },
          ]}
        >
          <View style={{ width: gutterWidth }}>
            {allDayHeight > 0 && (
              <Text style={[styles.allDayLabel, { color: theme.colors.textSecondary }, props.allDayLabelStyle]}>
                all-day
              </Text>
            )}
          </View>
          <View style={styles.clip}>
            <Animated.View style={[styles.strip, stripStyle]}>
              {days.map(({ idx, date }, i) => (
                <Column key={idx} idx={idx} gridWidth={gridWidth} visible={visible} >
                  <ScrollView
                    contentContainerStyle={styles.allDayColumn}
                    showsVerticalScrollIndicator={false}
                    scrollEnabled={allDayByDay[i].length > allDayMaxVisible}
                  >
                    {allDayByDay[i].map((event) => (
                      <View key={event.id} style={{ height: allDayChipHeight }}>
                        {renderAllDayEvent(event, date)}
                      </View>
                    ))}
                  </ScrollView>
                </Column>
              ))}
            </Animated.View>
          </View>
        </Animated.View>

        {/* Time grid */}
        <ScrollView
          style={styles.container}
          scrollEnabled={!scrollLocked}
          showsVerticalScrollIndicator={false}
          contentOffset={{ x: 0, y: 7 * hourHeight }}
          contentContainerStyle={{ paddingBottom: tabClearance }}
        >
          <View style={[styles.row, { height: gridHeight }]}>
            {/* Hour labels */}
            <View style={{ width: gutterWidth }} {...decorative}>
              {HOURS.map((hour) => (
                <View key={hour} style={{ height: hourHeight }}>
                  <Text
                    style={[styles.hourLabel, { color: theme.colors.textSecondary }, props.hourLabelStyle]}
                  >
                    {hour === 0 && !props.showMidnightLabel ? '' : hourName(hour)}
                  </Text>
                </View>
              ))}
            </View>

            <GestureDetector gesture={holdGesture}>
            <View style={styles.clip} onLayout={onGridLayout} collapsable={false}>
              {/* Hour lines don't move, so they sit outside the sliding strip */}
              {HOURS.map((hour) => (
                <View
                  key={hour}
                  pointerEvents="none"
                  style={[
                    styles.hourLine,
                    { top: (hour + 1) * hourHeight, borderBottomColor: theme.colors.borderLight },
                  ]}
                />
              ))}

              <Animated.View style={[styles.strip, stripStyle]}>
                {days.map(({ idx, date }, i) => (
                  <Column
                    key={idx}
                    idx={idx}
                    gridWidth={gridWidth}
                    visible={visible}
                    style={[styles.dayColumn, { borderLeftColor: theme.colors.borderLight }]}
                  >
                    {/* Screen readers can't press and hold on a spot, so offer a plain button */}
                    <View
                      style={StyleSheet.absoluteFill}
                      accessible={!!onTimeSlotPress}
                      accessibilityRole="button"
                      accessibilityLabel={`Add event on ${format(date, 'EEEE d MMMM')}`}
                      onAccessibilityTap={() => {
                        const d = new Date(date);
                        d.setHours(9, 0, 0, 0);
                        onTimeSlotPress?.(d);
                      }}
                    />
                    {timedByDay[i].map((event) => (
                      <Fragment key={event.id}>{renderEvent(event, date, eventStyle(event, date))}</Fragment>
                    ))}
                    {isToday(date) && <NowIndicator hourHeight={hourHeight} color={theme.colors.error} />}
                  </Column>
                ))}

                {/* The box that follows a press-and-hold */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.ghost,
                    { backgroundColor: theme.colors.primary + '40', borderColor: theme.colors.primary },
                    ghostStyle,
                  ]}
                  {...decorative}
                >
                  <Text style={[styles.ghostTitle, { color: theme.colors.text }]} numberOfLines={1}>
                    New Event
                  </Text>
                  <Text style={[styles.ghostTime, { color: theme.colors.text }]} numberOfLines={1}>
                    {ghostLabel}
                  </Text>
                </Animated.View>
              </Animated.View>
            </View>
            </GestureDetector>
          </View>
        </ScrollView>
      </View>
    </GestureDetector>
  );
}

/** One day's column on the sliding strip; its slot is idx × the (animated) column width. */
function Column({
  idx,
  gridWidth,
  visible,
  style,
  children,
}: {
  idx: number;
  gridWidth: SharedValue<number>;
  visible: SharedValue<number>;
  style?: object;
  children?: ReactNode;
}) {
  const animated = useAnimatedStyle(() => {
    const w = gridWidth.value / visible.value;
    return { left: idx * w, width: w };
  });
  return <Animated.View style={[styles.column, style, animated]}>{children}</Animated.View>;
}

function NowIndicator({ hourHeight, color }: { hourHeight: number; color: string }) {
  const now = new Date();
  const top = ((now.getHours() * 60 + now.getMinutes()) / 60) * hourHeight;
  return (
    <View style={[styles.nowIndicator, { top: top - 4 }]} pointerEvents="none" {...decorative}>
      <View style={[styles.nowDot, { backgroundColor: color }]} />
      <View style={[styles.nowLine, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
  headerRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  clip: {
    flex: 1,
    overflow: 'hidden',
  },
  strip: {
    ...StyleSheet.absoluteFillObject,
  },
  column: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  dayColumn: {
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  allDayLabel: {
    fontSize: 10,
    textAlign: 'right',
    paddingRight: 6,
    paddingTop: 5,
  },
  allDayColumn: {
    paddingHorizontal: 1,
    paddingTop: 2,
    gap: ALL_DAY_GAP,
  },
  hourLabel: {
    fontSize: 10,
    textAlign: 'right',
    paddingRight: 6,
    marginTop: -6,
  },
  hourLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  ghost: {
    position: 'absolute',
    borderRadius: 6,
    borderWidth: 1.5,
    paddingHorizontal: 5,
    paddingVertical: 3,
    zIndex: 20,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  ghostTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  ghostTime: {
    fontSize: 11,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  nowIndicator: {
    position: 'absolute',
    left: -4,
    right: 0,
    height: 8,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  nowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  nowLine: {
    flex: 1,
    height: 1.5,
  },
});
