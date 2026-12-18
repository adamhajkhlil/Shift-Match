export const APP_DEFAULTS = {
  name: 'ShiftMatch',
  timezone: import.meta.env.VITE_DEFAULT_TIMEZONE || 'Africa/Tunis',
  shiftSpanMinutes: 540, // 9 hours including 1h break
  breakDurationMinutes: 60, // 1 hour break
  paidMinutes: 480, // 8 hours paid
  weeklyDaysOffCount: 2,
  vapidPublicKey: import.meta.env.VITE_VAPID_PUBLIC_KEY || '',
} as const;
