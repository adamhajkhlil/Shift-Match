/** Translate Supabase/network errors into clear, non-technical messages */
export function friendlyErrorMessage(err: unknown): string {
  if (!err) return 'Something went wrong. Please try again.';
  const raw =
    typeof err === 'string'
      ? err
      : (err as { message?: string; error_description?: string })?.message ||
        (err as { error_description?: string })?.error_description ||
        'An unexpected error occurred.';

  const lower = raw.toLowerCase();
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return 'Unable to reach the server. Please check your internet connection and try again.';
  }
  if (lower.includes('duplicate key') || lower.includes('already exists') || lower.includes('unique constraint')) {
    return 'A record for this item already exists. Please refresh and check your list.';
  }
  if (lower.includes('row-level security') || lower.includes('not authorized') || lower.includes('permission denied')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('jwt expired') || lower.includes('invalid token')) {
    return 'Your session has expired. Please sign in with Google again.';
  }
  if (lower.includes('invalid shift duration')) {
    return raw;
  }
  if (lower.includes('must be')) {
    return raw;
  }
  return raw;
}
