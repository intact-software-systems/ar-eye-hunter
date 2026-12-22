import { describe, it } from 'vitest';

import {
    expectAwaitedSendOfOutageToArrive,
    expectHeldTailToMoveAfterOriginStops,
    expectHeldTrackToMoveWhileOriginSends,
    expectLateAwaitedSendBelowReplacedOnesToArrive,
    expectTrackToMovePastBothGapsOfOneRange,
    HELD_TRACK_LOSSES,
    PASSED_SEND_LOSSES,
    TWO_GAPS_IN_ONE_RANGE_LOSSES
} from './ws-queue-box-server-hop-order-loss-cases.ts';
import { createLossyLink } from './ws-queue-box-server-lossy-link-fixture.ts';

// The two "[R26]" limits under Ordering at the WS server in docs/rallar-alm-limits.md, reproduced (D1159).
describe('a hop-ordered WS track whose origin\'s send does not arrive', () => {
    it('delivers the copies behind it while the origin keeps sending', async () => {
        await expectHeldTrackToMoveWhileOriginSends(await createLossyLink(HELD_TRACK_LOSSES, []));
    }, 40_000);

    it('delivers the copies behind it after the origin stops', async () => {
        await expectHeldTailToMoveAfterOriginStops(await createLossyLink(HELD_TRACK_LOSSES, []));
    }, 40_000);

    it('delivers the copies behind both of two gaps one arrival revealed', async () => {
        await expectTrackToMovePastBothGapsOfOneRange(await createLossyLink(TWO_GAPS_IN_ONE_RANGE_LOSSES, []));
    }, 40_000);

    it('delivers a send the origin still awaits below 32 replaced ones', async () => {
        await expectLateAwaitedSendBelowReplacedOnesToArrive(await createLossyLink(PASSED_SEND_LOSSES, []));
    }, 40_000);

    it('delivers a send the origin still awaits below 32 replaced ones, both sent when its socket opens', async () => {
        await expectAwaitedSendOfOutageToArrive(await createLossyLink({}, []));
    }, 40_000);
});
