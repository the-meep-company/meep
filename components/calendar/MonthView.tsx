import { useCallback, useMemo, useRef, useState } from 'react';
import {
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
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
 */
type Zoom = 0 | 1 | 2 | 3;

/** How much the pinch has to scale before stepping to the next zoom level. */
const PINCH_STEP = 1.35;
/** Row height relative to the "fill the screen" height, and its floor, per level. */
const ROW_SCALE = [1, 1.4, 1.9, 2.4];
const ROW_MIN = [56, 96, 132, 170];

const CIRCLE = [34, 30, 30, 30];
const CELL_TOP = 6;
/** Space taken by the day number before any events. */
const headerHeight = (zoom: Zoom) => CELL_TOP + CIRCLE[zoom] + 4;

const BAR_H = 5;
const BAR_GAP = 3;
const CHIP_H = 18;
const CHIP_GAP = 3;
const MORE_H = 14;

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
  const zoom = Math.max(0, Math.min(MONTH_ZOOM_MAX, monthZoom)) as Zoom;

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

  // ---- Sizing: at zoom 0 the weeks share the visible height exactly ----
  const [viewportHeight, setViewportHeight] = useState(0);
  const visibleHeight = Math.max(0, viewportHeight - tabClearance);
  const fillHeight = viewportHeight ? visibleHeight / rows.length : ROW_MIN[0];
  const rowHeight = Math.max(ROW_MIN[zoom], fillHeight * ROW_SCALE[zoom]);

  // ---- Pinch to zoom, keeping the week under the fingers in place ----
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const rowLayouts = useRef<{ y: number; height: number }[]>([]);
  rowLayouts.current.length = rows.length; // drop a stale 6th week when the month has 5
  const pinchBase = useRef<number>(zoom);
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  /** Row index + fraction within it that should stay under the pinch focal point. */
  const anchor = useRef<{ row: number; fraction: number; focalY: number } | null>(null);

  const changeZoom = useCallback(
    (next: number, focalY: number) => {
      const contentY = scrollY.current + focalY;
      const layouts = rowLayouts.current;
      let row = layouts.findIndex((l) => l && contentY >= l.y && contentY < l.y + l.height);
      if (row < 0) row = contentY < 0 ? 0 : layouts.length - 1;
      const l = layouts[row];
      anchor.current = l
        ? { row, fraction: (contentY - l.y) / l.height, focalY }
        : null;
      LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
      setMonthZoom(next);
    },
    [setMonthZoom]
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .runOnJS(true)
        .onStart(() => {
          pinchBase.current = zoomRef.current;
        })
        .onUpdate((e) => {
          const steps =
            e.scale >= 1
              ? Math.floor(Math.log(e.scale) / Math.log(PINCH_STEP))
              : -Math.floor(Math.log(1 / e.scale) / Math.log(PINCH_STEP));
          const target = Math.max(0, Math.min(MONTH_ZOOM_MAX, pinchBase.current + steps));
          if (target !== zoomRef.current) {
            zoomRef.current = target;
            changeZoom(target, e.focalY);
          }
        }),
    [changeZoom]
  );

  const restoreAnchor = () => {
    const a = anchor.current;
    if (!a) return;
    const l = rowLayouts.current[a.row];
    if (!l) return;
    anchor.current = null;
    const y = Math.max(0, l.y + a.fraction * l.height - a.focalY);
    scrollRef.current?.scrollTo({ y, animated: false });
  };

  const handleDayPress = (d: Date) => {
    setSelectedDate(d);
    if (onDayPress) {
      onDayPress(d);
    } else {
      setView('day');
    }
  };

  const onViewportLayout = (e: LayoutChangeEvent) =>
    setViewportHeight(e.nativeEvent.layout.height);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = e.nativeEvent.contentOffset.y;
  };

  const renderEvents = (events: CalendarEvent[], inMonth: boolean) => {
    const space = rowHeight - headerHeight(zoom) - 4;
    const dim = inMonth ? 1 : 0.5;

    if (zoom === 0) {
      return (
        <View style={[styles.dotRow, { opacity: dim }]} {...decorative}>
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

    if (zoom === 1) {
      const shown = fitCount(space, BAR_H + BAR_GAP, events.length);
      return (
        <View style={[styles.stack, { gap: BAR_GAP, opacity: dim }]} {...decorative}>
          {events.slice(0, shown).map((e, i) => (
            <View key={i} style={[styles.bar, { backgroundColor: e.color + 'AA' }]} />
          ))}
          {more(shown)}
        </View>
      );
    }

    const shown = zoom === 2 ? fitCount(space, CHIP_H + CHIP_GAP, events.length) : events.length;
    return (
      <View style={[styles.stack, { gap: CHIP_GAP, opacity: dim }]} {...decorative}>
        {events.slice(0, shown).map((e, i) => (
          <View
            key={i}
            style={[
              zoom === 2 ? styles.chip : styles.chipDetailed,
              { backgroundColor: e.color + (e.isHabit ? '22' : '33') },
            ]}
          >
            <Text
              style={[styles.chipTitle, { color: theme.colors.text }]}
              numberOfLines={zoom === 2 ? 1 : 2}
            >
              {e.title}
            </Text>
            {zoom === 3 && !e.allDay && (
              <Text style={[styles.chipTime, { color: theme.colors.textSecondary }]} numberOfLines={1}>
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
        <View style={styles.viewport} onLayout={onViewportLayout} collapsable={false}>
          <ScrollView
            ref={scrollRef}
            onScroll={onScroll}
            scrollEventThrottle={32}
            scrollEnabled={zoom > 0}
            onContentSizeChange={restoreAnchor}
            contentContainerStyle={{ paddingBottom: tabClearance }}
            showsVerticalScrollIndicator={false}
          >
            {rows.map((week, rowIdx) => (
              <View
                key={rowIdx}
                onLayout={(e) => {
                  rowLayouts.current[rowIdx] = {
                    y: e.nativeEvent.layout.y,
                    height: e.nativeEvent.layout.height,
                  };
                }}
                style={[
                  styles.weekRow,
                  zoom === 3 ? { minHeight: rowHeight } : { height: rowHeight },
                  { borderTopColor: theme.colors.border },
                  styles.weekDivider,
                ]}
              >
                {week.map((d) => {
                  const inMonth = isSameMonth(d, monthStart);
                  const today = isToday(d);
                  const selected = isSameDay(d, selectedDate);
                  const events = sortEvents([
                    ...getEventsForDate(d),
                    ...generateHabitEventsForDate(activeHabits, d),
                  ]);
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
                  const circle = CIRCLE[zoom];

                  return (
                    <Pressable
                      key={d.toISOString()}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityHint="Opens this day"
                      onPress={() => handleDayPress(d)}
                      style={({ pressed }) => [styles.dayCell, pressed && { opacity: 0.6 }]}
                    >
                      <View
                        style={[
                          styles.dayCircle,
                          { width: circle, height: circle, borderRadius: circle / 2 },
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
                              fontSize: zoom === 0 ? 17 : 15,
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

                      {events.length > 0 && renderEvents(events, inMonth)}
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 2,
  },
  viewport: {
    flex: 1,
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
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  dayNumber: {
    fontVariant: ['tabular-nums'],
  },
  dotRow: {
    flexDirection: 'row',
    gap: 3,
    marginTop: 2,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stack: {
    alignSelf: 'stretch',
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
