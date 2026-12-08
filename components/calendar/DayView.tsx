import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { addDays, format, isToday } from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useHabitStore } from '@/stores/habitStore';
import { generateHabitEventsForDate } from '@/lib/habitHelpers';
import EventBlock from './EventBlock';
import TimeGrid from './TimeGrid';
import type { CalendarEvent } from '@/types';

const HOUR_HEIGHT = 60;
const PINCH_RANGE: [number, number] = [1, 2];

interface DayViewProps {
  onTimeSlotPress?: (date: Date) => void;
  onEventPress?: (event: CalendarEvent) => void;
}

/**
 * One day, or two side by side. Swipe sideways to move a day at a time; pinch
 * in for the two-day split, spread out to go back to one.
 */
export default function DayView({ onTimeSlotPress, onEventPress }: DayViewProps) {
  const { theme } = useThemeStore();
  const { selectedDate, setSelectedDate, getEventsForDate, dayColumns, setDayColumns } =
    useCalendarStore();
  const { getActiveHabits } = useHabitStore();
  const activeHabits = getActiveHabits();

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
  const onVisibleDaysChange = useCallback(
    (days: number) => setDayColumns(days === 2 ? 2 : 1),
    [setDayColumns],
  );

  return (
    <TimeGrid
      startDate={selectedDate}
      visibleDays={dayColumns}
      stepDays={1}
      onSwipe={onSwipe}
      pinchRange={PINCH_RANGE}
      onVisibleDaysChange={onVisibleDaysChange}
      hourHeight={HOUR_HEIGHT}
      gutterWidth={52}
      showMidnightLabel
      hourLabelStyle={styles.hourLabel}
      eventsForDay={eventsForDay}
      headerHeight={30}
      collapseHeaderAtOneDay
      renderHeader={(day) => {
        const today = isToday(day);
        return (
          <View
            style={styles.header}
            accessible
            accessibilityLabel={`${format(day, 'EEEE d MMMM')}${today ? ', today' : ''}`}
          >
            <Text style={[styles.headerName, { color: theme.colors.textSecondary }]}>
              {format(day, 'EEE')}
            </Text>
            <View style={[styles.headerNumber, today && { backgroundColor: theme.colors.primary }]}>
              <Text
                style={[
                  styles.headerNumberText,
                  { color: today ? theme.colors.onPrimary : theme.colors.text },
                ]}
              >
                {format(day, 'd')}
              </Text>
            </View>
          </View>
        );
      }}
      allDayChipHeight={26}
      allDayMaxVisible={4}
      renderAllDayEvent={(event) => (
        <EventBlock event={event} onPress={onEventPress} compact style={styles.allDayChip} />
      )}
      renderEvent={(event, _day, style) => (
        <EventBlock
          key={event.id}
          event={event}
          onPress={onEventPress}
          // Under ~45 minutes there's no room for a second line.
          inline={(style.height as number) < 44}
          style={[style, styles.event, (style.height as number) < 44 && styles.eventShort]}
        />
      )}
      onTimeSlotPress={onTimeSlotPress}
    />
  );
}

const styles = StyleSheet.create({
  hourLabel: {
    fontSize: 11,
    paddingRight: 8,
  },
  header: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  headerName: {
    fontSize: 12,
    fontWeight: '500',
    textTransform: 'uppercase',
  },
  headerNumber: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerNumberText: {
    fontSize: 14,
    fontWeight: '600',
  },
  allDayChip: {
    flex: 1,
    marginVertical: 0,
    justifyContent: 'center',
    paddingVertical: 3,
  },
  eventShort: {
    paddingVertical: 2,
  },
  event: {
    marginVertical: 0,
    left: 4,
    right: 6,
  },
});
