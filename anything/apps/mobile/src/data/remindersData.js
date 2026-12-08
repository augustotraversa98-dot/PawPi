import { formatLocalTime } from "@/utils/localeDateTime";
import { COLORS } from "@/constants/theme";
import { gt, actionLabel } from "@/utils/generatedCopy";

// ─────────────────────────────────────────────
// REMINDERS DATA MODEL
// ─────────────────────────────────────────────

// Reminder Status
export const REMINDER_STATUS = {
  UPCOMING: "upcoming",
  DUE_SOON: "due_soon",
  DUE_NOW: "due_now",
  OVERDUE: "overdue",
  COMPLETED: "completed",
  SNOOZED: "snoozed",
  DISABLED: "disabled",
};

// Reminder Types
export const REMINDER_TYPES = {
  FEEDING: "feeding",
  WATER: "water",
  WALK: "walk",
  MEDICATION: "medication",
  PREVENTIVE: "preventive",
  VACCINE: "vaccine",
  VET_APPOINTMENT: "vet_appointment",
  GENERAL_CHECK: "general_check",
  WEIGHT_CHECK: "weight_check",
  PHOTO_CHECK: "photo_check",
  WELLNESS_CHECK: "wellness_check",
  MEDICAL_CARE: "medical_care",
};

// Repeat Rules
export const REPEAT_RULES = {
  ONCE: "once",
  DAILY: "daily",
  WEEKLY: "weekly",
  BIWEEKLY: "biweekly",
  MONTHLY: "monthly",
  CUSTOM: "custom",
};

// Priority Levels
export const PRIORITY_LEVELS = {
  NORMAL: "normal",
  IMPORTANT: "important",
  TIME_SENSITIVE: "time_sensitive",
};

// Photo Check Body Areas
export const PHOTO_CHECK_AREAS = {
  PAWS: "paws",
  EARS: "ears",
  EYES: "eyes",
  TEETH: "teeth",
  SKIN_FUR: "skin_fur",
  FACE: "face",
  FULL_BODY: "full_body",
};

// Default frequencies for photo checks
export const DEFAULT_PHOTO_FREQUENCIES = {
  [PHOTO_CHECK_AREAS.PAWS]: REPEAT_RULES.WEEKLY,
  [PHOTO_CHECK_AREAS.EYES]: REPEAT_RULES.WEEKLY,
  [PHOTO_CHECK_AREAS.EARS]: REPEAT_RULES.BIWEEKLY,
  [PHOTO_CHECK_AREAS.TEETH]: REPEAT_RULES.MONTHLY,
  [PHOTO_CHECK_AREAS.SKIN_FUR]: REPEAT_RULES.MONTHLY,
  [PHOTO_CHECK_AREAS.FACE]: REPEAT_RULES.MONTHLY,
  [PHOTO_CHECK_AREAS.FULL_BODY]: REPEAT_RULES.MONTHLY,
};

// Helper to calculate reminder status
export function getReminderStatus(reminder) {
  if (reminder.status === REMINDER_STATUS.DISABLED)
    return REMINDER_STATUS.DISABLED;
  if (reminder.status === REMINDER_STATUS.COMPLETED)
    return REMINDER_STATUS.COMPLETED;
  if (reminder.snoozedUntil && new Date(reminder.snoozedUntil) > new Date()) {
    return REMINDER_STATUS.SNOOZED;
  }

  const now = new Date();
  const triggerTime = new Date(reminder.nextTriggerAt);
  const diffMinutes = (triggerTime - now) / (1000 * 60);

  if (diffMinutes < -15) return REMINDER_STATUS.OVERDUE;
  if (diffMinutes <= 0) return REMINDER_STATUS.DUE_NOW;
  if (diffMinutes <= 60) return REMINDER_STATUS.DUE_SOON;
  return REMINDER_STATUS.UPCOMING;
}

// Helper to get time display
export function getTimeDisplay(reminder) {
  const now = new Date();
  const triggerTime = new Date(reminder.nextTriggerAt);
  const diffMinutes = Math.round((triggerTime - now) / (1000 * 60));

  if (diffMinutes < -15) {
    const count = Math.abs(diffMinutes);
    return gt("generatedUi.timeDisplay.overdue", `${count} min overdue`, { count });
  }
  if (diffMinutes <= 0) {
    return gt("generatedUi.timeDisplay.now", "now");
  }
  if (diffMinutes < 60) {
    return gt("generatedUi.timeDisplay.inMinutes", `in ${diffMinutes} min`, {
      count: diffMinutes,
    });
  }
  if (diffMinutes < 1440) {
    const hours = Math.floor(diffMinutes / 60);
    return gt(
      "generatedUi.timeDisplay.inHours",
      `in ${hours} ${hours === 1 ? "hour" : "hours"}`,
      { count: hours },
    );
  }
  return formatLocalTime(triggerTime, {
    hour: "numeric",
    minute: "2-digit",
  });
}

// Helper to group reminders by time
export function groupRemindersByTime(reminders) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  // Calendar-day boundaries (setDate), not + 24 h: a 25-hour DST day would put tomorrow's 23:30 in "this week".
  const dayAfterTomorrow = new Date(today);
  dayAfterTomorrow.setDate(dayAfterTomorrow.getDate() + 2);
  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const groups = {
    now: [],
    today: [],
    tomorrow: [],
    thisWeek: [],
    later: [],
  };

  reminders.forEach((reminder) => {
    const status = getReminderStatus(reminder);
    const triggerTime = new Date(reminder.nextTriggerAt);

    // Skip completed and disabled
    if (
      status === REMINDER_STATUS.COMPLETED ||
      status === REMINDER_STATUS.DISABLED
    ) {
      return;
    }

    if (
      status === REMINDER_STATUS.OVERDUE ||
      status === REMINDER_STATUS.DUE_NOW
    ) {
      groups.now.push(reminder);
    } else if (triggerTime < tomorrow) {
      groups.today.push(reminder);
    } else if (triggerTime < dayAfterTomorrow) {
      groups.tomorrow.push(reminder);
    } else if (triggerTime < weekEnd) {
      groups.thisWeek.push(reminder);
    } else {
      groups.later.push(reminder);
    }
  });

  return groups;
}

// Snooze options
// `label` is a getter so it resolves in the CURRENT language each time the picker renders (this is a
// module-level constant; it cannot call a hook). `value`/`unit` are what the logic reads — never localized.
export const SNOOZE_OPTIONS = [
  {
    get label() {
      return gt("generatedUi.snooze.minutes10", "10 minutes");
    },
    value: 10,
    unit: "minutes",
  },
  {
    get label() {
      return gt("generatedUi.snooze.minutes30", "30 minutes");
    },
    value: 30,
    unit: "minutes",
  },
  {
    get label() {
      return gt("generatedUi.snooze.hour1", "1 hour");
    },
    value: 60,
    unit: "minutes",
  },
  {
    get label() {
      return gt("generatedUi.snooze.tonight", "Tonight");
    },
    value: "tonight",
    unit: "special",
  },
  {
    get label() {
      return gt("generatedUi.snooze.tomorrow", "Tomorrow");
    },
    value: "tomorrow",
    unit: "special",
  },
];

// When a snooze option ends, from `now`. "Tonight" is 20:00 today; "Tomorrow" is 09:00 the next day.
export const TONIGHT_HOUR = 20;
export const TOMORROW_HOUR = 9;
export function snoozeUntilFor(option, now = new Date()) {
  const value = option?.value ?? option;
  if (value === "tonight") {
    const until = new Date(now);
    until.setHours(TONIGHT_HOUR, 0, 0, 0);
    // Only offered before 19:00 (snoozeOptionsAt); a stale tap later than 20:00 must not jump to TOMORROW night.
    return until > now ? until : new Date(now.getTime() + 60 * 60 * 1000);
  }
  if (value === "tomorrow") {
    const until = new Date(now);
    until.setDate(until.getDate() + 1);
    until.setHours(TOMORROW_HOUR, 0, 0, 0);
    return until;
  }
  const minutes = Number(value);
  return new Date(now.getTime() + (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60 * 1000);
}

// The snooze choices that make sense right now. "Tonight" is left out from 19:00: 20:00 is then less than the
// "1 hour" choice away (and after 20:00 it used to snooze to TOMORROW night, later than "Tomorrow" itself).
export function snoozeOptionsAt(now = new Date()) {
  const hourFromNow = new Date(now.getTime() + 60 * 60 * 1000);
  return SNOOZE_OPTIONS.filter((option) => option.value !== "tonight" || snoozeUntilFor(option, now) > hourFromNow);
}

// Reminder type labels and icons. `label`/`actionLabel` are getters: this is a module-level constant
// (no hooks), and a getter resolves the wording in the CURRENT language at each read.
export const REMINDER_TYPE_CONFIG = {
  [REMINDER_TYPES.FEEDING]: {
    get label() {
      return gt("generatedUi.reminderType.feeding", "Feeding");
    },
    icon: "🍽️",
    color: "#FFB74D",
    get actionLabel() {
      return actionLabel("logFood");
    },
  },
  [REMINDER_TYPES.WATER]: {
    get label() {
      return gt("generatedUi.reminderType.water", "Water");
    },
    icon: "💧",
    color: "#64B5F6",
    get actionLabel() {
      return actionLabel("logWater");
    },
  },
  [REMINDER_TYPES.WALK]: {
    get label() {
      return gt("generatedUi.reminderType.walk", "Walk");
    },
    icon: "🚶",
    color: "#81C784",
    get actionLabel() {
      return actionLabel("startWalk");
    },
  },
  [REMINDER_TYPES.MEDICATION]: {
    get label() {
      return gt("generatedUi.reminderType.medication", "Medication");
    },
    icon: "💊",
    color: "#9575CD",
    get actionLabel() {
      return actionLabel("markGiven");
    },
  },
  [REMINDER_TYPES.PREVENTIVE]: {
    get label() {
      return gt("generatedUi.reminderType.preventive", "Preventive Care");
    },
    icon: "🛡️",
    color: "#4DB6AC",
    get actionLabel() {
      return actionLabel("markDone");
    },
  },
  [REMINDER_TYPES.VACCINE]: {
    get label() {
      return gt("generatedUi.reminderType.vaccine", "Vaccine");
    },
    icon: "💉",
    color: "#4DD0E1",
    get actionLabel() {
      return actionLabel("markDone");
    },
  },
  [REMINDER_TYPES.VET_APPOINTMENT]: {
    get label() {
      return gt("generatedUi.reminderType.vetAppointment", "Vet Appointment");
    },
    icon: "🩺",
    color: COLORS.coral,
    get actionLabel() {
      return actionLabel("viewDetails");
    },
  },
  [REMINDER_TYPES.GENERAL_CHECK]: {
    get label() {
      return gt("generatedUi.reminderType.generalCheck", "General Check");
    },
    icon: "✅",
    color: COLORS.sage,
    get actionLabel() {
      return actionLabel("startCheck");
    },
  },
  [REMINDER_TYPES.WEIGHT_CHECK]: {
    get label() {
      return gt("generatedUi.reminderType.weightCheck", "Weight Check");
    },
    icon: "⚖️",
    color: "#FFD54F",
    get actionLabel() {
      return actionLabel("logWeight");
    },
  },
  [REMINDER_TYPES.PHOTO_CHECK]: {
    get label() {
      return gt("generatedUi.reminderType.photoCheck", "Photo Check");
    },
    icon: "📸",
    color: "#64B5F6",
    get actionLabel() {
      return actionLabel("takePhoto");
    },
  },
};
