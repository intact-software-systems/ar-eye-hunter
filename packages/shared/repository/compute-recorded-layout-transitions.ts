import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS } from '../api/api-config.ts';
import {
    isLayoutTransitionInsideWindow,
    isReplacedLayoutNeeded,
    type OverlayLayoutTransition
} from './overlay-layout-transition.ts';

/**
 * A memory guard, not a timing bound. Time bounds the history; this count only keeps a clock that never advances, or
 * promotions that arrive faster than one a second, from growing it. More than sixteen promotions inside the largest
 * overlap drop the oldest first even while its own window is still open, which is accepted.
 */
export const MAX_RECORDED_LAYOUT_TRANSITIONS = 16;

/**
 * The history after `transition` is recorded, newest first. An entry stays while the largest overlap any session may
 * be served, measured from its own replacement instant or from its last need, has not passed, and while an older one
 * stays, which it links to the accepted layout. The new one is dated no earlier than the newest
 * recorded one, which it followed: the clock reads the earliest the server's time can be, and that can step back when a
 * less precise sample is adopted.
 */
export function computeRecordedLayoutTransitions(
    recorded: readonly OverlayLayoutTransition[],
    transition: OverlayLayoutTransition
): readonly OverlayLayoutTransition[] {
    const replacedAtEpochMs = Math.max(
        transition.replacedAtEpochMs,
        recorded[0]?.replacedAtEpochMs ?? transition.replacedAtEpochMs
    );
    const oldestKept = recorded.findLastIndex((entry) =>
        isLayoutTransitionInsideWindow(entry, replacedAtEpochMs, MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS) ||
        isReplacedLayoutNeeded(entry, replacedAtEpochMs - MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS)
    );
    return [{ ...transition, replacedAtEpochMs }, ...recorded.slice(0, oldestKept + 1)].slice(
        0,
        MAX_RECORDED_LAYOUT_TRANSITIONS
    );
}
