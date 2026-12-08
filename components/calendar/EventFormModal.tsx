import { useEffect, useState } from 'react';
import {
  StyleSheet, View, Text, TextInput, TouchableOpacity,
  Modal, ScrollView, Platform, KeyboardAvoidingView,
} from 'react-native';
import { addHours, startOfDay, addMinutes } from 'date-fns';
import { useThemeStore } from '@/stores/themeStore';
import { useSolidSurfaceColor } from '@/lib/glass';
import { useCalendarStore } from '@/stores/calendarStore';
import { useColorStore } from '@/stores/colorStore';
import { EVENT_COLORS, type CalendarEvent } from '@/types';
import { useReduceMotion, hitSlopFor, a11yState } from '@/lib/accessibility';

// Spoken names for the swatches in EVENT_COLORS (screen readers can't describe a hex).
const COLOR_NAMES: Record<string, string> = {
  '#6C5CE7': 'purple',
  '#FF6B6B': 'coral',
  '#4ECDC4': 'teal',
  '#FFD93D': 'yellow',
  '#2563EB': 'blue',
  '#10B981': 'green',
  '#F59E0B': 'amber',
  '#EF4444': 'red',
  '#8B5CF6': 'violet',
  '#EC4899': 'pink',
};

interface EventFormModalProps {
  visible: boolean;
  initialDate?: Date;
  editEvent?: CalendarEvent | null;
  onClose: () => void;
  onEventSaved?: (event: CalendarEvent) => void;
}

export default function EventFormModal({
  visible,
  initialDate,
  editEvent,
  onClose,
  onEventSaved,
}: EventFormModalProps) {
  const { theme } = useThemeStore();
  const solidColor = useSolidSurfaceColor();
  const reduceMotion = useReduceMotion();
  const { addEvent, updateEvent, deleteEvent } = useCalendarStore();

  const defaultStart = initialDate ?? new Date();
  const defaultEnd = addHours(defaultStart, 1);

  const [title, setTitle] = useState(editEvent?.title ?? '');
  const [description, setDescription] = useState(editEvent?.description ?? '');
  // Times are minutes since midnight, so a slot picked at 9:15 keeps its quarter hour.
  const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
  const [startMin, setStartMin] = useState(
    minutesOf(editEvent ? new Date(editEvent.startTime) : defaultStart)
  );
  const [endMin, setEndMin] = useState(
    minutesOf(editEvent ? new Date(editEvent.endTime) : defaultEnd)
  );
  const [selectedColor, setSelectedColor] = useState(
    editEvent?.color ?? EVENT_COLORS[0]
  );

  // The modal stays mounted between uses, so reload the fields each time it opens.
  useEffect(() => {
    if (!visible) return;
    const start = editEvent ? new Date(editEvent.startTime) : initialDate ?? new Date();
    const end = editEvent ? new Date(editEvent.endTime) : addHours(start, 1);
    setTitle(editEvent?.title ?? '');
    setDescription(editEvent?.description ?? '');
    setStartMin(minutesOf(start));
    setEndMin(minutesOf(end));
    setSelectedColor(editEvent?.color ?? EVENT_COLORS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, editEvent, initialDate]);
  const shift = (m: number, delta: number) => (m + delta + 24 * 60) % (24 * 60);

  const handleSave = () => {
    if (!title.trim()) return;

    const baseDate = initialDate ?? (editEvent ? new Date(editEvent.startTime) : new Date());
    const startTime = addMinutes(startOfDay(baseDate), startMin);
    let endTime = addMinutes(startOfDay(baseDate), endMin);
    // An end at or before the start runs past midnight.
    if (endTime <= startTime) endTime = addMinutes(endTime, 24 * 60);

    if (editEvent) {
      updateEvent(editEvent.id, {
        title: title.trim(),
        description: description.trim() || undefined,
        startTime,
        endTime,
        color: selectedColor,
      });
    } else {
      const newEvent: CalendarEvent = {
        id: Date.now().toString() + Math.random().toString(36).slice(2, 7),
        title: title.trim(),
        description: description.trim() || undefined,
        startTime,
        endTime,
        allDay: false,
        color: selectedColor,
        source: 'local',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      addEvent(newEvent);
      onEventSaved?.(newEvent);
    }

    // Learn color preference when the user has made a meaningful manual choice.
    // Events have no category field, so key learning off the title.
    const trimmedTitle = title.trim();
    if (trimmedTitle) {
      const isMeaningfulChange = editEvent
        ? selectedColor !== editEvent.color
        : selectedColor !== EVENT_COLORS[0];
      if (isMeaningfulChange) {
        useColorStore.getState().learnColorPreference(trimmedTitle, selectedColor);
      }
    }

    resetAndClose();
  };

  const handleDelete = () => {
    if (editEvent) {
      deleteEvent(editEvent.id);
    }
    resetAndClose();
  };

  const resetAndClose = () => {
    setTitle('');
    setDescription('');
    setSelectedColor(EVENT_COLORS[0]);
    onClose();
  };

  const formatHour = (m: number) => {
    const h = Math.floor(m / 60);
    const mm = String(m % 60).padStart(2, '0');
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
  };

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      transparent
      onRequestClose={resetAndClose}
    >
      {/* Lift the sheet above the keyboard instead of letting it cover the fields */}
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          accessibilityViewIsModal
          style={[
            styles.modal,
            {
              backgroundColor: solidColor, // sheets must be solid: glass `surface` is see-through
              borderRadius: theme.borderRadius.lg,
            },
          ]}
        >
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* Header */}
            <View style={styles.header}>
              <TouchableOpacity
                onPress={resetAndClose}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                hitSlop={hitSlopFor(20)}
              >
                <Text style={{ color: theme.colors.textSecondary, fontSize: 16 }}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <Text
                accessibilityRole="header"
                style={[styles.headerTitle, { color: theme.colors.text }]}
              >
                {editEvent ? 'Edit Event' : 'New Event'}
              </Text>
              <TouchableOpacity
                onPress={handleSave}
                accessibilityRole="button"
                accessibilityLabel="Save event"
                {...a11yState({ disabled: !title.trim() })}
                hitSlop={hitSlopFor(20)}
              >
                <Text
                  style={{
                    color: title.trim() ? theme.colors.primary : theme.colors.textTertiary,
                    fontSize: 16,
                    fontWeight: '600',
                  }}
                >
                  Save
                </Text>
              </TouchableOpacity>
            </View>

            {/* Title */}
            <TextInput
              style={[
                styles.titleInput,
                {
                  color: theme.colors.text,
                  borderBottomColor: theme.colors.border,
                },
              ]}
              placeholder="Event title"
              accessibilityLabel="Event title"
              placeholderTextColor={theme.colors.textTertiary}
              value={title}
              onChangeText={setTitle}
              autoFocus
            />

            {/* Description */}
            <TextInput
              style={[
                styles.descInput,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surfaceSecondary,
                  borderRadius: theme.borderRadius.sm,
                },
              ]}
              placeholder="Description (optional)"
              accessibilityLabel="Description, optional"
              placeholderTextColor={theme.colors.textTertiary}
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={3}
            />

            {/* Time pickers (simplified hour selectors) */}
            <Text
              accessibilityRole="header"
              style={[styles.label, { color: theme.colors.textSecondary }]}
            >
              Time
            </Text>
            <View style={styles.timeRow}>
              <View style={styles.timePicker}>
                <Text style={[styles.timeLabel, { color: theme.colors.textTertiary }]}>
                  Start
                </Text>
                <View style={styles.hourButtons}>
                  <TouchableOpacity
                    onPress={() => setStartMin((m) => shift(m, -60))}
                    accessibilityRole="button"
                    accessibilityLabel={`Start time one hour earlier, currently ${formatHour(startMin)}`}
                    hitSlop={hitSlopFor(24)}
                  >
                    <Text style={[styles.hourArrow, { color: theme.colors.primary }]}>
                      ‹
                    </Text>
                  </TouchableOpacity>
                  <Text style={[styles.hourText, { color: theme.colors.text }]}>
                    {formatHour(startMin)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setStartMin((m) => shift(m, 60))}
                    accessibilityRole="button"
                    accessibilityLabel={`Start time one hour later, currently ${formatHour(startMin)}`}
                    hitSlop={hitSlopFor(24)}
                  >
                    <Text style={[styles.hourArrow, { color: theme.colors.primary }]}>
                      ›
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={[styles.timeDash, { color: theme.colors.textTertiary }]}>
                –
              </Text>

              <View style={styles.timePicker}>
                <Text style={[styles.timeLabel, { color: theme.colors.textTertiary }]}>
                  End
                </Text>
                <View style={styles.hourButtons}>
                  <TouchableOpacity
                    onPress={() => setEndMin((m) => shift(m, -60))}
                    accessibilityRole="button"
                    accessibilityLabel={`End time one hour earlier, currently ${formatHour(endMin)}`}
                    hitSlop={hitSlopFor(24)}
                  >
                    <Text style={[styles.hourArrow, { color: theme.colors.primary }]}>
                      ‹
                    </Text>
                  </TouchableOpacity>
                  <Text style={[styles.hourText, { color: theme.colors.text }]}>
                    {formatHour(endMin)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setEndMin((m) => shift(m, 60))}
                    accessibilityRole="button"
                    accessibilityLabel={`End time one hour later, currently ${formatHour(endMin)}`}
                    hitSlop={hitSlopFor(24)}
                  >
                    <Text style={[styles.hourArrow, { color: theme.colors.primary }]}>
                      ›
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Color picker */}
            <Text
              accessibilityRole="header"
              style={[styles.label, { color: theme.colors.textSecondary }]}
            >
              Color
            </Text>
            <View
              style={styles.colorRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="Event color"
            >
              {EVENT_COLORS.map((color) => (
                <TouchableOpacity
                  key={color}
                  onPress={() => setSelectedColor(color)}
                  accessibilityRole="radio"
                  accessibilityLabel={`Color: ${COLOR_NAMES[color] ?? color}`}
                  {...a11yState({ checked: selectedColor === color })}
                  hitSlop={hitSlopFor(28)}
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: color,
                      borderWidth: selectedColor === color ? 3 : 0,
                      borderColor: theme.colors.text,
                    },
                  ]}
                />
              ))}
            </View>

            {/* Delete button (edit mode only) */}
            {editEvent && (
              <TouchableOpacity
                onPress={handleDelete}
                accessibilityRole="button"
                accessibilityLabel="Delete event"
                style={[
                  styles.deleteBtn,
                  {
                    backgroundColor: theme.colors.error + '15',
                    borderRadius: theme.borderRadius.md,
                  },
                ]}
              >
                <Text style={{ color: theme.colors.error, fontWeight: '600' }}>
                  Delete Event
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  modal: {
    maxHeight: '85%',
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
  },
  titleInput: {
    fontSize: 22,
    fontWeight: '600',
    paddingVertical: 12,
    borderBottomWidth: 1,
    marginBottom: 16,
  },
  descInput: {
    fontSize: 15,
    padding: 12,
    minHeight: 60,
    textAlignVertical: 'top',
    marginBottom: 20,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  timePicker: {
    flex: 1,
    alignItems: 'center',
  },
  timeLabel: {
    fontSize: 11,
    marginBottom: 4,
  },
  hourButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  hourArrow: {
    fontSize: 24,
    fontWeight: '300',
    paddingHorizontal: 8,
  },
  hourText: {
    fontSize: 16,
    fontWeight: '600',
    minWidth: 80,
    textAlign: 'center',
  },
  timeDash: {
    fontSize: 18,
    paddingHorizontal: 8,
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 24,
  },
  colorDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  deleteBtn: {
    padding: 14,
    alignItems: 'center',
    marginTop: 8,
  },
});
