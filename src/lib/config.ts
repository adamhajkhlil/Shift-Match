export const APP_DEFAULTS = {
  name: 'ShiftMatch',
  timezone: import.meta.env.VITE_DEFAULT_TIMEZONE || 'Africa/Tunis',
  shiftSpanMinutes: 540, // 40h contract default: 9-hour span including 1h break
  breakDurationMinutes: 60, // 40h contract default; 28h contract has no break
  paidMinutes: 480, // 40h contract default; 28h contract pays 7h per shift
  weeklyDaysOffCount: 2, // 40h contract default; 28h contract has 3 days off
  vapidPublicKey: import.meta.env.VITE_VAPID_PUBLIC_KEY || '',
} as const;
