import { StyleSheet, View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { format, setHours, setMinutes, startOfDay, differenceInMinutes } from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useHabitStore } from '@/stores/habitStore';
import { generateHabitEventsForDate } from '@/lib/habitHelpers';
import EventBlock from './EventBlock';
import { useTabBarClearance } from '@/components/navigation/FloatingTabBar';
import { decorative } from '@/lib/accessibility';
import type { CalendarEvent } from '@/types';

const HOUR_HEIGHT = 60;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const ALL_DAY_CHIP_HEIGHT = 26;
const ALL_DAY_MAX_VISIBLE = 4;
// Fit whole chips only; beyond the cap the strip scrolls.
const ALL_DAY_MAX_HEIGHT = ALL_DAY_CHIP_HEIGHT * ALL_DAY_MAX_VISIBLE;

interface DayViewProps {
  onTimeSlotPress?: (date: Date) => void;
  onEventPress?: (event: CalendarEvent) => void;
}

export default function DayView({ onTimeSlotPress, onEventPress }: DayViewProps) {
  const { theme } = useThemeStore();
  const tabClearance = useTabBarClearance();
  const { selectedDate, getEventsForDate } = useCalendarStore();
  const { getActiveHabits } = useHabitStore();
  const realEvents = getEventsForDate(selectedDate);
  const habitEvents = generateHabitEventsForDate(getActiveHabits(), selectedDate);
  const allEvents = [...realEvents, ...habitEvents];
  // All-day events sit in a strip above the grid instead of spanning the full day.
  const allDayEvents = allEvents.filter((e) => e.allDay);
  const events = allEvents.filter((e) => !e.allDay);

  const getEventPosition = (event: CalendarEvent) => {
    const start = new Date(event.startTime);
    const end = new Date(event.endTime);
    const dayStart = startOfDay(selectedDate);
    const topMinutes = differenceInMinutes(start, dayStart);
    const durationMinutes = differenceInMinutes(end, start);
    return {
      top: (topMinutes / 60) * HOUR_HEIGHT,
      height: Math.max((durationMinutes / 60) * HOUR_HEIGHT, 24),
    };
  };

  const handleTimeSlotPress = (hour: number) => {
    if (!onTimeSlotPress) return;
    const date = setMinutes(setHours(selectedDate, hour), 0);
    onTimeSlotPress(date);
  };

  return (
    <View style={styles.container}>
      {allDayEvents.length > 0 && (
        <View style={[styles.allDaySection, { borderBottomColor: theme.colors.border }]}>
          <Text style={[styles.allDayLabel, { color: theme.colors.textSecondary }]}>all-day</Text>
          <ScrollView
            style={{ flex: 1, maxHeight: ALL_DAY_MAX_HEIGHT }}
            contentContainerStyle={styles.allDayList}
            showsVerticalScrollIndicator={false}
            scrollEnabled={allDayEvents.length > ALL_DAY_MAX_VISIBLE}
          >
            {allDayEvents.map((event) => (
              <EventBlock
                key={event.id}
                event={event}
                onPress={onEventPress}
                compact
                style={styles.allDayChip}
              />
            ))}
          </ScrollView>
        </View>
      )}
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingBottom: tabClearance }}
        showsVerticalScrollIndicator={false}
        contentOffset={{ x: 0, y: 7 * HOUR_HEIGHT }} // scroll to 7am
      >
        <View style={styles.timeGrid}>
          {/* Time labels + grid lines */}
          {HOURS.map((hour) => {
            const hourName =
              hour === 0 ? '12 AM' : hour < 12 ? `${hour} AM` : hour === 12 ? '12 PM' : `${hour - 12} PM`;
            return (
            <TouchableOpacity
              key={hour}
              onPress={() => handleTimeSlotPress(hour)}
              activeOpacity={0.6}
              style={[styles.hourRow, { height: HOUR_HEIGHT }]}
              accessibilityRole="button"
              accessibilityLabel={`Add event at ${hourName}`}
            >
              <Text style={[styles.hourLabel, { color: theme.colors.textSecondary }]}>
                {hourName}
              </Text>
              <View
                style={[styles.hourLine, { borderBottomColor: theme.colors.borderLight }]}
              />
            </TouchableOpacity>
            );
          })}
  
          {/* Events overlay */}
          <View style={styles.eventsOverlay}>
            {events.map((event) => {
              const pos = getEventPosition(event);
              return (
                <EventBlock
                  key={event.id}
                  event={event}
                  onPress={onEventPress}
                  style={{
                    position: 'absolute',
                    top: pos.top,
                    left: 60,
                    right: 8,
                    height: pos.height,
                  }}
                />
              );
            })}
          </View>
  
          {/* Current time indicator */}
          <CurrentTimeIndicator theme={theme} selectedDate={selectedDate} />
        </View>
      </ScrollView>
    </View>
  );
}

function CurrentTimeIndicator({
  theme,
  selectedDate,
}: {
  theme: any;
  selectedDate: Date;
}) {
  const now = new Date();
  const isToday =
    now.toDateString() === new Date(selectedDate).toDateString();
  if (!isToday) return null;

  const minutes = now.getHours() * 60 + now.getMinutes();
  const top = (minutes / 60) * HOUR_HEIGHT;

  return (
    <View style={[styles.nowIndicator, { top }]} pointerEvents="none" {...decorative}>
      <View style={[styles.nowDot, { backgroundColor: theme.colors.error }]} />
      <View style={[styles.nowLine, { backgroundColor: theme.colors.error }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  allDaySection: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: 4,
    paddingBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  allDayLabel: {
    width: 52,
    fontSize: 11,
    textAlign: 'right',
    paddingRight: 8,
    paddingTop: 6,
  },
  allDayList: {
    // Match the timed events' left: 60 (52 label + 8) / right: 8 insets.
    paddingLeft: 8,
    paddingRight: 8,
  },
  allDayChip: {
    height: ALL_DAY_CHIP_HEIGHT - 2,
    justifyContent: 'center',
    paddingVertical: 3,
  },
  timeGrid: {
    position: 'relative',
  },
  hourRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  hourLabel: {
    width: 52,
    fontSize: 11,
    textAlign: 'right',
    paddingRight: 8,
    marginTop: -6,
  },
  hourLine: {
    flex: 1,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  eventsOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  nowIndicator: {
    position: 'absolute',
    left: 48,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  nowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: -4,
  },
  nowLine: {
    flex: 1,
    height: 1.5,
  },
});
