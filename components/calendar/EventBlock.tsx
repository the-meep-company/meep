import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { format } from 'date-fns';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useThemeStore } from '@/stores/themeStore';
import { decorative } from '@/lib/accessibility';
import type { CalendarEvent } from '@/types';

interface EventBlockProps {
  event: CalendarEvent;
  style?: object;
  compact?: boolean;
  /** Short events: the time follows the title on one line instead of sitting under it. */
  inline?: boolean;
  onPress?: (event: CalendarEvent) => void;
}

export default function EventBlock({ event, style, compact, inline, onPress }: EventBlockProps) {
  const { theme } = useThemeStore();
  const startTime = new Date(event.startTime);
  const endTime = new Date(event.endTime);
  const isHabit = event.isHabit === true;
  const isAiPlaced = event.scheduleSource === 'ai';
  const isGoogle = event.source === 'google';

  const handlePress = () => {
    if (isGoogle) {
      Alert.alert('Google Calendar Event', 'This event is read-only. Edit it in Google Calendar.');
      return;
    }
    onPress?.(event);
  };

  const label = [
    event.title,
    event.allDay ? 'all day' : `${format(startTime, 'h:mm a')} to ${format(endTime, 'h:mm a')}`,
    isHabit ? 'recurring habit' : null,
    isAiPlaced && !isGoogle ? 'scheduled by AI' : null,
    isGoogle ? 'from Google Calendar, read only' : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <TouchableOpacity
      onPress={handlePress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={isGoogle ? undefined : 'Opens event details'}
      style={[
        styles.container,
        {
          backgroundColor: event.color + (isHabit ? '18' : '22'),
          borderRadius: theme.borderRadius.sm / 2,
          opacity: isHabit ? 0.9 : 1,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.colorBar,
          {
            backgroundColor: isAiPlaced && !isHabit ? theme.colors.primary : event.color,
            opacity: isHabit ? 0.5 : 1,
          },
        ]}
        {...decorative}
      />
      <View style={[styles.content, !compact && !inline && styles.contentTop]}>
        <View style={styles.titleRow}>
          {isHabit && (
            <FontAwesome name="refresh" size={10} color={event.color} style={styles.habitIcon} {...decorative} />
          )}
          <Text
            style={[styles.title, { color: theme.colors.text, flexShrink: 1 }]}
            numberOfLines={compact || inline ? 1 : 2}
          >
            {event.title}
          </Text>
          {inline && !event.allDay && (
            <Text
              style={[styles.time, styles.inlineTime, { color: theme.colors.textSecondary }]}
              numberOfLines={1}
            >
              {format(startTime, 'h:mm a')}
            </Text>
          )}
          <View style={styles.spacer} />
          {isAiPlaced && !isGoogle && (
            <FontAwesome name="magic" size={10} color={theme.colors.text} style={styles.aiIcon} {...decorative} />
          )}
          {isGoogle && (
            <FontAwesome name="google" size={10} color={event.color} style={styles.googleIcon} {...decorative} />
          )}
        </View>
        {!compact && !inline && (
          <Text style={[styles.time, { color: theme.colors.textSecondary }]}>
            {event.allDay
              ? 'All day'
              : `${format(startTime, 'h:mm a')} – ${format(endTime, 'h:mm a')}`}
          </Text>
        )}
        </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    padding: 4,
    marginVertical: 1,
    overflow: 'hidden',
  },
  colorBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 1.5,
    marginRight: 6,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
  },
  contentTop: {
    // Timed blocks read from the top, like iOS Calendar, rather than floating mid-block.
    justifyContent: 'flex-start',
  },
  inlineTime: {
    marginTop: 0,
    marginLeft: 6,
    flexShrink: 0,
  },
  spacer: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  habitIcon: {
    marginRight: 4,
  },
  aiIcon: {
    marginLeft: 4,
  },
  googleIcon: {
    marginLeft: 4,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
  },
  time: {
    fontSize: 11,
    marginTop: 2,
  },
});
