/** More than the clocks of servers that follow one time source differ by, and little of the time a report counts. */
const MAX_LAYOUT_CLOCK_LEAD_MS = 10_000;

/**
 * Whether a server whose clock says `nowEpochMs` plans from the stored layout's time on. A time further ahead is of a
 * clock that was wrong, and it must not end the room's dead-link reports until the others get there.
 */
export function isCredibleLayoutTime(updatedAtEpochMs: number, nowEpochMs: number): boolean {
    return updatedAtEpochMs - nowEpochMs <= MAX_LAYOUT_CLOCK_LEAD_MS;
}
