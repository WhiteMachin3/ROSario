/** Preferences are optional. Browsers can deny storage access or exhaust its quota. */
export function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // React state still holds the preference for this visit.
  }
}
