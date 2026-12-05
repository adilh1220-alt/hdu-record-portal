// Mobile Tactile Haptic Feedback Utility for Critical Clinical Actions
// Uses Web Vibration API with mobile/touch detection and graceful no-op fallback.

type HapticPattern = number | number[];

function isMobileTouchContext(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const hasNarrowViewport = window.innerWidth < 768;
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const hasTouch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  return hasNarrowViewport || (hasCoarsePointer && hasTouch);
}

function trigger(pattern: HapticPattern): void {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    if (localStorage.getItem('hdu_haptic_disabled') === 'true') return;
    if (typeof navigator.vibrate !== 'function') return;
    if (!isMobileTouchContext()) return;
    navigator.vibrate(pattern);
  } catch {
    // Gracefully ignore when blocked by browser/iframe policy
  }
}

export const haptic = {
  /** Subtle single pulse for opening critical confirmations or primary taps */
  tap: (): void => trigger(12),

  /** Crisp double-tap tactile confirmation for Save / Save & Download actions */
  save: (): void => trigger([18, 35, 28]),

  /** Firm alert pulse for destructive Delete / Purge / Discard actions */
  delete: (): void => trigger([36, 32, 42]),

  /** Triple alert pulse for validation failures or critical warnings */
  warning: (): void => trigger([30, 30, 30]),
};
