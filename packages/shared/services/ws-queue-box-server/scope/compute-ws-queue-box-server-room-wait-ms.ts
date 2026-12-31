const ROOM_WAIT_MIN_MS = 50;
/** The room is asked again after this part of the time the message has waited, as a divisor. */
const ROOM_WAIT_AGE_DIVISOR = 50;

/**
 * How long a message kept because its room was behind it waits until the room is asked again. A room that catches up
 * does so soon after the arrival, so the wait grows with the time since then: the message is let in at most about a
 * fiftieth of its wait later than the room allows it, and one whose room never catches up costs ever less.
 */
export function computeWsQueueBoxServerRoomWaitMs(waitedMs: number): number {
    return Math.max(ROOM_WAIT_MIN_MS, Math.floor(waitedMs / ROOM_WAIT_AGE_DIVISOR));
}
