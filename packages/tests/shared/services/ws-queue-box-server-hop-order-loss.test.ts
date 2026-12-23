import { describe, it } from 'vitest';

import {
    expectAwaitedSendOfOutageToArrive,
    expectHeldTrackToWaitWhileOriginSends,
    expectLateAwaitedSendBelowReplacedOnesToArrive,
    HELD_TRACK_LOSSES,
    PASSED_SEND_LOSSES
} from './ws-queue-box-server-hop-order-loss-cases.ts';
import { createLossyLink } from './ws-queue-box-server-lossy-link-fixture.ts';

// The first is the limit D1173 states for 1.0; the others are what D1174 ruled.
describe('a hop-ordered WS track whose origin\'s send does not arrive', () => {
    it('holds the copies behind it while the origin keeps sending', async () => {
        await expectHeldTrackToWaitWhileOriginSends(await createLossyLink(HELD_TRACK_LOSSES, []));
    }, 40_000);

    it('delivers a send the origin still awaits below 32 replaced ones', async () => {
        await expectLateAwaitedSendBelowReplacedOnesToArrive(await createLossyLink(PASSED_SEND_LOSSES, []));
    }, 40_000);

    it('delivers a send the origin still awaits below 32 replaced ones, both sent when its socket opens and it is still in the room', async () => {
        await expectAwaitedSendOfOutageToArrive(await createLossyLink({}, []));
    }, 40_000);
});
