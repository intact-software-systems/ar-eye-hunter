import { describe, it } from 'vitest';

import {
    expectAwaitedSendOfOutageToArrive,
    expectHeldTailToMoveAfterOriginStops,
    expectHeldTrackToMoveWhileOriginSends,
    expectLateAwaitedSendBelowReplacedOnesToArrive,
    expectTrackToMovePastBothGapsOfOneRange,
    HELD_TRACK_LOSSES,
    PASSED_SEND_LOSSES,
    TWO_GAPS_IN_ONE_RANGE_LOSSES,
    type HopOrderLosses
} from '../../../shared/services/ws-queue-box-server-hop-order-loss-cases.ts';
import {
    createLossyLinkTo,
    LOSSY_LINK_ORIGIN,
    LOSSY_LINK_PEER,
    type LossyLink
} from '../../../shared/services/ws-queue-box-server-lossy-link-fixture.ts';
import { connect } from '../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import { createReceiptCluster, instanceInput, startInstance } from './test-support/create-receipt-cluster.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

// The cases of ws-queue-box-server-hop-order-loss.test.ts, the server on PostgreSQL and the origin on its own stores.
describe('a hop-ordered WS track on PostgreSQL whose origin\'s send does not arrive', () => {
    postgresIt('delivers the copies behind it while the origin keeps sending', async () => {
        await expectHeldTrackToMoveWhileOriginSends(await createPostgresLossyLink(HELD_TRACK_LOSSES));
    }, 60_000);

    postgresIt('delivers the copies behind it after the origin stops', async () => {
        await expectHeldTailToMoveAfterOriginStops(await createPostgresLossyLink(HELD_TRACK_LOSSES));
    }, 60_000);

    postgresIt('delivers the copies behind both of two gaps one arrival revealed', async () => {
        await expectTrackToMovePastBothGapsOfOneRange(await createPostgresLossyLink(TWO_GAPS_IN_ONE_RANGE_LOSSES));
    }, 60_000);

    postgresIt('delivers a send the origin still awaits below 32 replaced ones', async () => {
        await expectLateAwaitedSendBelowReplacedOnesToArrive(await createPostgresLossyLink(PASSED_SEND_LOSSES));
    }, 60_000);

    postgresIt('delivers a send the origin still awaits below 32 replaced ones, both sent when its socket opens', async () => {
        await expectAwaitedSendOfOutageToArrive(await createPostgresLossyLink({}));
    }, 60_000);
});

async function createPostgresLossyLink(losses: HopOrderLosses): Promise<LossyLink> {
    const instance = await startInstance(
        await createReceiptCluster(),
        instanceInput('server', [LOSSY_LINK_ORIGIN, LOSSY_LINK_PEER])
    );
    return createLossyLinkTo({
        instance,
        originSocket: await connect(instance, LOSSY_LINK_ORIGIN),
        peer: await connect(instance, LOSSY_LINK_PEER)
    }, { losses, lostReceiptsOf: [], orderingKey: 'chat' });
}
