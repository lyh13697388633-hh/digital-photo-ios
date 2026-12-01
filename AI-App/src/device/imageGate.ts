/**
 * The frame answers one HTTP request at a time and rejects anything that queued behind it:
 * measured on 设备1 (RSSI -71, ~20KB/s), 2 concurrent images both succeed, 4 concurrent 502s
 * two of them at exactly 10.0s, and one `/deviceInfo` alongside 3 images 502s too. Thumbnail
 * generation is therefore gated to a single transfer in flight; hero images stay outside the
 * gate, which keeps the worst case at the 2 concurrent requests the device was measured to take.
 */
const MAX_IN_FLIGHT = 1;
/** expo-file-system never gives up on a stalled link, so a wedged holder must not freeze the
 * queue. Kept above the slowest measured full-size download (533KB in 43s). */
const SLOT_TIMEOUT = 120_000;

export const SLOT_THUMB = 1;

interface Waiter {
  prio: number;
  seq: number;
  cancelled: () => boolean;
  take: () => void;
}

let inFlight = 0;
let issued = 0;
const waiters: Waiter[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function drain(): void {
  while (inFlight < MAX_IN_FLIGHT && waiters.length > 0) {
    waiters.sort((a, b) => a.prio - b.prio || a.seq - b.seq);
    const next = waiters.shift()!;
    // A cell scrolled away while queued: drop it instead of spending the slot on it.
    if (next.cancelled()) continue;
    next.take();
  }
}

/**
 * Resolves once the caller owns the device's only image slot; the resolved function frees it.
 * `cancelled` lets an unmounted caller be skipped before it is ever granted the slot.
 */
export function acquireImageSlot(
  prio: number = SLOT_THUMB,
  cancelled: () => boolean = () => false,
): Promise<() => void> {
  return new Promise((resolve) => {
    let released = false;
    waiters.push({
      prio,
      seq: ++issued,
      cancelled,
      take: () => {
        inFlight += 1;
        emit();
        const release = () => {
          if (released) return;
          released = true;
          clearTimeout(timer);
          inFlight -= 1;
          drain();
          emit();
        };
        const timer = setTimeout(release, SLOT_TIMEOUT);
        resolve(release);
      },
    });
    drain();
    emit();
  });
}

/** True while a transfer owns the slot or something is still queued behind it. */
export function imageGateBusy(): boolean {
  return inFlight > 0 || waiters.length > 0;
}

export function subscribeImageGate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
