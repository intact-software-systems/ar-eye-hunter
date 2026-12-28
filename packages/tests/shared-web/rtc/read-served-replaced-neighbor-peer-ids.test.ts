import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readServedReplacedNeighborPeerIds } from '@shared-web/browser/rtc/read-served-replaced-neighbor-peer-ids.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { readableLayoutTransitionsCache, setCurrentAcceptedServerOverlayById, setReplacedLayoutNeeded } from '@shared/repository/overlays-repository.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createRoomTransportFixture, type RoomTransportFixture } from '../realtime/create-room-transport-fixture.ts';
import { createNativeRealtimeLaneFixture } from '../realtime/native-realtime-lane-fixture.ts';

const ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const OVERLAP_MS = 15_000;

let openPeer: WebRtcConnectionService.Peer;
let closedPeer: WebRtcConnectionService.Peer;

/** The lane stands for the connection's own channel. */
async function readConnectedPeer(open: boolean): Promise<WebRtcConnectionService.Peer> {
    const { peer, channel } = await createNativeRealtimeLaneFixture('peer', 'motion', { open });
    return { ...peer, channel };
}

describe('the neighbours of a replaced layout that a page\'s direct sends still reach', () => {
    beforeEach(async () => {
        openPeer = await readConnectedPeer(true);
        closedPeer = await readConnectedPeer(false);
        vi.useFakeTimers();
        configureTestCacheRepositories();
    });
    afterEach(() => vi.useRealTimers());

    it('are the connected members of it, for the first half of its overlap', () => {
        const accepted = replaceLayout(['old', 'old-closed', 'left'], ['new']);

        expect(readPeerIds(accepted)).toEqual(['old']);
        vi.advanceTimersByTime(OVERLAP_MS / 2);
        expect(readPeerIds(accepted)).toEqual([]);
    });

    it('stay for as long as a page needs that layout', () => {
        const accepted = replaceLayout(['old'], ['new']);
        vi.advanceTimersByTime(OVERLAP_MS / 2 - 1_000);
        const { overlayId } = accepted.acceptedOverlay;
        setReplacedLayoutNeeded({ overlayId, transition: readableLayoutTransitionsCache().read(overlayId)![0]!, neededForMs: 5_000 });

        vi.advanceTimersByTime(4_000);
        expect(readPeerIds(accepted)).toEqual(['old']);
        vi.advanceTimersByTime(1_500);
        expect(readPeerIds(accepted)).toEqual([]);
    });
});

/** The page takes a layout with one set of neighbours, then one with another. */
function replaceLayout(before: readonly string[], after: readonly string[]): RoomTransportFixture {
    const [replaced, accepted] = [before, after].map((acceptedPeerIds, index) =>
        createRoomTransportFixture({
            roomRef: ROOM,
            sessionIds: ['self', 'old', 'old-closed', 'new'],
            acceptedPeerIds,
            version: index + 1
        })
    ) as [RoomTransportFixture, RoomTransportFixture];
    for (const { acceptedOverlay } of [replaced, accepted]) {
        setCurrentAcceptedServerOverlayById(acceptedOverlay.overlayId, acceptedOverlay);
    }
    return accepted;
}

function readPeerIds({ snapshot, acceptedOverlay }: RoomTransportFixture): readonly string[] {
    const { middleware } = createDefaultApiMiddlewareTestDouble({
        middleware: {
            webRtcConnectionService: { readPeer: (peerId) => peerId === 'old-closed' ? closedPeer : openPeer },
            webRtcOverlayMulticastManager: { replacedLayoutOverlapMs: OVERLAP_MS }
        }
    });
    return readServedReplacedNeighborPeerIds({ middleware }, snapshot, acceptedOverlay);
}
