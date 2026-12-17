import type { ControllerInput, Input } from '../protocol/messages.ts';

const neutral: ControllerInput = { pitch: 0, roll: 0 };

export function createLatestInput(timeoutMs: number, rollFadeMs = 0) {
  let latest: Input | undefined;
  let updatedAt = 0;
  let staleReported = false;
  return {
    accept(message: Input, now: number) {
      if (latest && message.sequence <= latest.sequence) return false;
      latest = message;
      updatedAt = now;
      staleReported = false;
      return true;
    },
    reset() {
      latest = undefined;
      staleReported = false;
    },
    read(now: number, onStale?: () => void) {
      if (!latest) return neutral;
      const remaining = timeoutMs - (now - updatedAt);
      if (remaining > 0) {
        if (remaining >= rollFadeMs) return latest.payload;
        return { ...latest.payload, roll: latest.payload.roll * remaining / rollFadeMs };
      }
      if (!staleReported) {
        staleReported = true;
        onStale?.();
      }
      return neutral;
    },
  };
}
