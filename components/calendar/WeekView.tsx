import { useCallback, useState } from 'react';
import {
  StyleSheet, View, Text, TouchableOpacity, PixelRatio,
  type StyleProp, type TextStyle, type NativeSyntheticEvent, type TextLayoutEventData,
} from 'react-native';
import { startOfWeek, addDays, format, isSameDay, isToday } from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useHabitStore } from '@/stores/habitStore';
import { generateHabitEventsForDate } from '@/lib/habitHelpers';
import TimeGrid from './TimeGrid';
import type { CalendarEvent } from '@/types';

const HOUR_HEIGHT = 52;
// Half the theme's small radius (12) so chips read as rectangles, not pills.
const CHIP_RADIUS = 5;
const HEADER_HEIGHT = 52;
const ALL_DAY_CHIP_HEIGHT = 18;
const ALL_DAY_MAX_VISIBLE = 5;
const EVENT_LINE_HEIGHT = 12;
const EVENT_PADDING_V = 2;

interface WeekViewProps {
  onTimeSlotPress?: (date: Date) => void;
  onEventPress?: (event: CalendarEvent) => void;
}

export default function WeekView({ onTimeSlotPress, onEventPress }: WeekViewProps) {
  const { theme } = useThemeStore();
  const { selectedDate, setSelectedDate, setView, getEventsForDate } = useCalendarStore();
  const { getActiveHabits } = useHabitStore();
  const activeHabits = getActiveHabits();
  const weekStart = startOfWeek(selectedDate, { weekStartsOn: 1 }); // Monday
  const lineHeight = EVENT_LINE_HEIGHT * PixelRatio.getFontScale();

  const eventsForDay = (day: Date) => [
    ...getEventsForDate(day),
    ...generateHabitEventsForDate(activeHabits, day),
  ];

  const onSwipe = useCallback(
    (delta: number) => {
      const current = useCalendarStore.getState().selectedDate;
      setSelectedDate(addDays(current, delta));
    },
    [setSelectedDate],
  );

  const handleDayPress = (day: Date) => {
    setSelectedDate(day);
    setView('day');
  };

  return (
    <TimeGrid
      startDate={weekStart}
      visibleDays={7}
      stepDays={7}
      onSwipe={onSwipe}
      hourHeight={HOUR_HEIGHT}
      gutterWidth={48}
      eventsForDay={eventsForDay}
      headerHeight={HEADER_HEIGHT}
      renderHeader={(day) => {
        const today = isToday(day);
        const selected = isSameDay(day, selectedDate);
        return (
          <TouchableOpacity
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
      }}
      allDayChipHeight={ALL_DAY_CHIP_HEIGHT}
      allDayMaxVisible={ALL_DAY_MAX_VISIBLE}
      allDayLabelStyle={styles.allDayLabel}
      renderAllDayEvent={(event, day) => (
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => onEventPress?.(event)}
          accessibilityRole="button"
          accessibilityLabel={`${event.title}, ${format(day, 'EEEE')}, all day`}
          style={[
            styles.allDayChip,
            { backgroundColor: event.color + '33', borderRadius: CHIP_RADIUS },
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
      )}
      renderEvent={(event, _day, style) => {
        const height = style.height as number;
        // Wrap the title onto as many lines as the block has room for.
        const lines = Math.max(1, Math.floor((height - EVENT_PADDING_V * 2) / lineHeight));
        return (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => onEventPress?.(event)}
            accessibilityRole="button"
            accessibilityLabel={`${event.title}, ${format(new Date(event.startTime), 'EEEE h:mm a')} to ${format(new Date(event.endTime), 'h:mm a')}${event.isHabit ? ', habit' : ''}`}
            style={[
              style,
              styles.weekEvent,
              {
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
      }}
      onTimeSlotPress={onTimeSlotPress}
    />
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
  dayHeader: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 2,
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
  allDayLabel: {
    fontSize: 9,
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
  weekEvent: {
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
