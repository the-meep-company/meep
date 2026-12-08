import { useState } from 'react';
import {
  StyleSheet, View, Text, ScrollView, TouchableOpacity, PixelRatio,
  type StyleProp, type TextStyle, type NativeSyntheticEvent, type TextLayoutEventData,
} from 'react-native';
import {
  startOfWeek, addDays, format, isSameDay, isToday,
  startOfDay, differenceInMinutes,
} from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useHabitStore } from '@/stores/habitStore';
import { generateHabitEventsForDate } from '@/lib/habitHelpers';
import { useTabBarClearance } from '@/components/navigation/FloatingTabBar';
import { decorative } from '@/lib/accessibility';
import type { CalendarEvent } from '@/types';

const HOUR_HEIGHT = 52;
// Half the theme's small radius (12) so chips read as rectangles, not pills.
const CHIP_RADIUS = 5;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const ALL_DAY_CHIP_HEIGHT = 18;
const ALL_DAY_GAP = 2;
const ALL_DAY_MAX_VISIBLE = 5;
const EVENT_LINE_HEIGHT = 12;
const EVENT_PADDING_V = 2;
const hourName = (hour: number) =>
  hour === 0 ? '12 AM' : hour < 12 ? `${hour} AM` : hour === 12 ? '12 PM' : `${hour - 12} PM`;

interface WeekViewProps {
  onTimeSlotPress?: (date: Date) => void;
  onEventPress?: (event: CalendarEvent) => void;
}

export default function WeekView({ onTimeSlotPress, onEventPress }: WeekViewProps) {
  const { theme } = useThemeStore();
  const tabClearance = useTabBarClearance();
  const { selectedDate, setSelectedDate, setView, getEventsForDate } = useCalendarStore();
  const { getActiveHabits } = useHabitStore();
  const activeHabits = getActiveHabits();
  const weekStart = startOfWeek(selectedDate, { weekStartsOn: 1 }); // Monday
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const eventsByDay = days.map((day) => [
    ...getEventsForDate(day),
    ...generateHabitEventsForDate(activeHabits, day),
  ]);
  // All-day events go in a strip under the day headers instead of spanning the grid.
  const allDayByDay = eventsByDay.map((events) => events.filter((e) => e.allDay));
  const timedByDay = eventsByDay.map((events) => events.filter((e) => !e.allDay));
  const maxAllDay = Math.max(0, ...allDayByDay.map((events) => events.length));
  // Fit whole chips only; beyond the cap the strip scrolls.
  const allDayRowHeight =
    Math.min(maxAllDay, ALL_DAY_MAX_VISIBLE) * (ALL_DAY_CHIP_HEIGHT + ALL_DAY_GAP);
  const lineHeight = EVENT_LINE_HEIGHT * PixelRatio.getFontScale();

  const getEventStyle = (event: CalendarEvent) => {
    const start = new Date(event.startTime);
    const end = new Date(event.endTime);
    const dayStart = startOfDay(start);
    const topMin = differenceInMinutes(start, dayStart);
    const durMin = differenceInMinutes(end, start);
    return {
      top: (topMin / 60) * HOUR_HEIGHT,
      height: Math.max((durMin / 60) * HOUR_HEIGHT, 18),
    };
  };

  const handleDayPress = (day: Date) => {
    setSelectedDate(day);
    setView('day');
  };

  return (
    <View style={styles.container}>
      {/* Day headers */}
      <View style={[styles.headerRow, { borderBottomColor: theme.colors.border }]}>
        <View style={styles.timeGutter} />
        {days.map((day) => {
          const today = isToday(day);
          const selected = isSameDay(day, selectedDate);
          return (
            <TouchableOpacity
              key={day.toISOString()}
              style={styles.dayHeader}
              onPress={() => handleDayPress(day)}
              accessibilityRole="button"
              accessibilityLabel={`${format(day, 'EEEE d MMMM')}${today ? ', today' : ''}${selected ? ', selected' : ''}`}
              accessibilityHint="Opens this day"
            >
              <Text
                style={[
                  styles.dayName,
                  { color: today ? theme.colors.text : theme.colors.textSecondary },
                ]}
              >
                {format(day, 'EEE')}
              </Text>
              <View
                style={[
                  styles.dayNumber,
                  today && { backgroundColor: theme.colors.primary },
                  selected &&
                    !today && { borderWidth: 1.5, borderColor: theme.colors.primary },
                ]}
              >
                <Text
                  style={[
                    styles.dayNumberText,
                    { color: today ? theme.colors.onPrimary : theme.colors.text },
                  ]}
                >
                  {format(day, 'd')}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* All-day strip */}
      {maxAllDay > 0 && (
        <View style={[styles.allDayRow, { borderBottomColor: theme.colors.border }]}>
          <View style={styles.timeGutter}>
            <Text style={[styles.allDayLabel, { color: theme.colors.textSecondary }]}>all-day</Text>
          </View>
          <ScrollView
            style={{ flex: 1, maxHeight: allDayRowHeight }}
            contentContainerStyle={styles.allDayColumns}
            showsVerticalScrollIndicator={false}
            scrollEnabled={maxAllDay > ALL_DAY_MAX_VISIBLE}
          >
            {days.map((day, dayIndex) => (
              <View key={day.toISOString()} style={styles.allDayColumn}>
                {allDayByDay[dayIndex].map((event) => (
                  <TouchableOpacity
                    key={event.id}
                    activeOpacity={0.7}
                    onPress={() => onEventPress?.(event)}
                    accessibilityRole="button"
                    accessibilityLabel={`${event.title}, ${format(day, 'EEEE')}, all day`}
                    style={[
                      styles.allDayChip,
                      {
                        backgroundColor: event.color + '33',
                        borderRadius: CHIP_RADIUS,
                      },
                    ]}
                  >
                    <View style={[styles.colorBar, { backgroundColor: event.color }]} />
                    <Text
                      style={[styles.weekEventTitle, styles.allDayTitle, { color: theme.colors.text }]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.2}
                    >
                      {event.title}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Time grid */}
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentOffset={{ x: 0, y: 7 * HOUR_HEIGHT }}
        contentContainerStyle={{ paddingBottom: tabClearance }}
      >
        <View style={styles.grid}>
          {/* Hour rows */}
          {HOURS.map((hour) => (
            <View
              key={hour}
              style={[styles.hourRow, { height: HOUR_HEIGHT }]}
            >
              <View style={styles.timeGutter} {...decorative}>
                <Text style={[styles.hourLabel, { color: theme.colors.textSecondary }]}>
                  {hour === 0 ? '' : hourName(hour)}
                </Text>
              </View>
              {days.map((day) => (
                <TouchableOpacity
                  key={day.toISOString()}
                  style={[
                    styles.cell,
                    { borderColor: theme.colors.borderLight },
                  ]}
                  activeOpacity={0.6}
                  accessibilityRole="button"
                  accessibilityLabel={`Add event, ${format(day, 'EEEE d MMMM')} at ${hourName(hour)}`}
                  onPress={() => {
                    if (onTimeSlotPress) {
                      const d = new Date(day);
                      d.setHours(hour, 0, 0, 0);
                      onTimeSlotPress(d);
                    }
                  }}
                />
              ))}
            </View>
          ))}

          {/* Event overlays: same gutter + 7 flex columns as the grid so blocks line up exactly */}
          <View style={styles.eventsOverlay} pointerEvents="box-none">
            <View style={styles.timeGutter} pointerEvents="none" />
            {days.map((day, dayIndex) => (
              <View key={day.toISOString()} style={styles.eventColumn} pointerEvents="box-none">
                {timedByDay[dayIndex].map((event) => {
                  const pos = getEventStyle(event);
                  // Wrap the title onto as many lines as the block has room for.
                  const lines = Math.max(
                    1,
                    Math.floor((pos.height - EVENT_PADDING_V * 2) / lineHeight),
                  );
                  return (
                    <TouchableOpacity
                      key={event.id}
                      activeOpacity={0.7}
                      onPress={() => onEventPress?.(event)}
                      accessibilityRole="button"
                      accessibilityLabel={`${event.title}, ${format(new Date(event.startTime), 'EEEE h:mm a')} to ${format(new Date(event.endTime), 'h:mm a')}${event.isHabit ? ', habit' : ''}`}
                      style={[
                        styles.weekEvent,
                        {
                          top: pos.top,
                          height: pos.height,
                          backgroundColor: event.color + (event.isHabit ? '20' : '33'),
                          borderRadius: CHIP_RADIUS,
                          opacity: event.isHabit ? 0.85 : 1,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.colorBar,
                          { backgroundColor: event.color, opacity: event.isHabit ? 0.5 : 1 },
                        ]}
                      />
                      <WrappedTitle
                        title={event.title}
                        maxLines={lines}
                        style={[styles.weekEventTitle, { color: theme.colors.text, lineHeight }]}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/**
 * Wraps a title only between words. Narrow week columns would otherwise break
 * long words mid-word ("Medicatio / n"); when that happens, cut the title off at
 * the line before the bad break and let iOS end it with "…" instead.
 */
function WrappedTitle({
  title,
  maxLines,
  style,
}: {
  title: string;
  maxLines: number;
  style: StyleProp<TextStyle>;
}) {
  // Re-measure whenever the title or available lines change.
  const layoutKey = `${title}|${maxLines}`;
  const [measured, setMeasured] = useState<{ key: string; cap: number } | null>(null);
  const lineCap = measured?.key === layoutKey ? measured.cap : null;

  const handleTextLayout = (e: NativeSyntheticEvent<TextLayoutEventData>) => {
    if (lineCap !== null) return; // already measured
    const { lines } = e.nativeEvent;
    let cap = maxLines;
    for (let i = 0; i < Math.min(lines.length, maxLines) - 1; i++) {
      const end = lines[i].text;
      const next = lines[i + 1].text;
      if (isWordChar(end[end.length - 1]) && isWordChar(next[0])) {
        cap = i + 1;
        break;
      }
    }
    setMeasured({ key: layoutKey, cap });
  };

  return (
    <Text
      style={style}
      numberOfLines={lineCap ?? maxLines}
      onTextLayout={lineCap === null ? handleTextLayout : undefined}
    >
      {title}
    </Text>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  timeGutter: {
    width: 48,
  },
  dayHeader: {
    flex: 1,
    alignItems: 'center',
  },
  dayName: {
    fontSize: 11,
    fontWeight: '500',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  dayNumber: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumberText: {
    fontSize: 16,
    fontWeight: '600',
  },
  allDayRow: {
    flexDirection: 'row',
    paddingVertical: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  allDayLabel: {
    fontSize: 9,
    textAlign: 'right',
    paddingRight: 6,
    paddingTop: 4,
  },
  allDayColumns: {
    flexDirection: 'row',
  },
  allDayColumn: {
    flex: 1,
    paddingHorizontal: 1,
    gap: ALL_DAY_GAP,
  },
  allDayChip: {
    height: ALL_DAY_CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    overflow: 'hidden',
  },
  allDayTitle: {
    flex: 1,
  },
  colorBar: {
    width: 2.5,
    alignSelf: 'stretch',
    borderRadius: 1.25,
    marginRight: 3,
  },
  grid: {
    position: 'relative',
  },
  hourRow: {
    flexDirection: 'row',
  },
  hourLabel: {
    fontSize: 10,
    textAlign: 'right',
    paddingRight: 6,
    marginTop: -6,
  },
  cell: {
    flex: 1,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  eventsOverlay: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
  },
  eventColumn: {
    flex: 1,
  },
  weekEvent: {
    position: 'absolute',
    left: 1,
    right: 1,
    flexDirection: 'row',
    padding: EVENT_PADDING_V,
    overflow: 'hidden',
  },
  weekEventTitle: {
    flex: 1,
    fontSize: 10,
    fontWeight: '600',
  },
});
