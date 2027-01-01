import type { RallarCrdtDocument } from '@shared-web/browser/rallar-crdt.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { runWithClaimableDeadline } from '@shared/resilience/timing/run-with-claimable-deadline.ts';

import type { Board } from '../room-document.ts';
import { ArrivalWait } from './arrival-wait.ts';

/** The longest that a player waits for a room to open. The largest drawings took up to 29 s. Chosen (D1490). */
export const longestOpeningMs = 60_000;
const limits = { quietMs: 10_000, longestMs: longestOpeningMs };
const checkMs = 500;
export const missingDrawing = 'Could not load the latest drawing. Leave and rejoin the room.';

/** Waits for `catchUp`, which reads the drawing's history: a long one takes a while. */
export async function waitForHistory(document: RallarCrdtDocument<Board>, timers: Timers, catchUp: Promise<void>) {
    const readUpdates = () => document.health().seenUpdateCount;
    const wait = new ArrivalWait(timers.nowMs(), readUpdates());
    while (!wait.isOver(timers.nowMs(), readUpdates(), limits)) {
        const result = await runWithClaimableDeadline(timers, checkMs, () => catchUp);
        if (result.kind === 'settled') {
            return;
        }
    }
    throw new Error(missingDrawing);
}
