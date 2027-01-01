import type { ArrivedDrawing } from '../room-document.ts';
import type { ArrivalWait } from './arrival-wait.ts';

/** How long a guest's edit may wait while nothing new of the drawing arrives. */
const confirmMs = 8000;
/** The host's page pauses for up to 30 s once it has sent its share of large versions. */
const pausePartMs = 1000;
const longestPauseMs = 30_000;
/** Before a guest's edit the host may have its own version and those of two more guests to send. Chosen (D1490). */
const longestConfirmMs = 120_000;
/** The owner has a minute. */
const reviewMs = 65_000;

export interface EditOnItsWay {
    wait: ArrivalWait;
    /** The owner looks at the edit before it joins the room. */
    reviewing?: boolean;
    /** The parts the edit goes out in. */
    parts: number;
    /** The edit, or a part of it, is still going out. */
    sending?: boolean;
}

/** Whether a guest has waited long enough to be told that the room did not take their edit. */
export function isUnconfirmed(edit: EditOnItsWay, { updates, parts }: ArrivedDrawing, nowMs: number) {
    if (edit.reviewing) {
        return edit.wait.isOver(nowMs, updates, { quietMs: reviewMs, longestMs: reviewMs + longestConfirmMs });
    }
    const pauseMs = Math.min(longestPauseMs, Math.max(parts, edit.parts) * pausePartMs);
    const quietMs = edit.sending ? longestConfirmMs : confirmMs + pauseMs;
    return edit.wait.isOver(nowMs, updates, { quietMs, longestMs: longestConfirmMs });
}
