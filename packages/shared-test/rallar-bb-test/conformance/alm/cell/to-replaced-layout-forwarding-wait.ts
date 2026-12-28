import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import type { RallarBlackBoxTestWaitCommand } from '../../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toPauseCommand } from '../to-pause-command.ts';

/**
 * The page waits out the forwarding window of the layout the reshape replaced: a sender forwards over that layout for
 * the first part of the overlap the server states (`computeReplacedLayoutForwardingMs`), so a send inside it can leave
 * on a direct edge the path no longer has. No page-observable witness of the window's end exists today, so the settle
 * waits the bound itself; the bound is the server's, read from `/api/config` by the lane, never a constant of its own.
 * The wait starts once the page accepted the layout its head read names or one that replaced it, so it covers the
 * promotion of the layout the page accepted then only: a later promotion, an RTT re-plan or a presence change during
 * the wait or the body, opens a window of its own that nothing here waits out. Nor does it wait for a page that lacks a
 * connection of the new layout for 4 s and has the replaced one served longer (D1439).
 */
export function toReplacedLayoutForwardingWait(
    step: AlmConformanceStepInput,
    statedOverlapMs: number
): RallarBlackBoxTestWaitCommand {
    return toPauseCommand(step, 'replaced-layout-forwarding', computeReplacedLayoutForwardingMs(statedOverlapMs));
}
