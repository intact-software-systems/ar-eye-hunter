import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { findGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';

import { advanceUntil } from '../../shared/advance-until.ts';
import {
    ORIGIN_ROOM,
    toOriginSnapshotAfterLeave
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import type { ConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    CHAIN,
    createOrderedFrame,
    createRelayedFrames,
    CURRENT,
    openPage,
    readResourceId,
    settle
} from './rtc-frame-between-layouts-fixture.ts';

/** The page `y` takes in a frame of `a`, which `b` passed on. `a` leaves the room before the page hands it to its app. */
describe('a frame taken in before its sender left', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('is handed to the app', async () => {
        const [frame] = await createRelayedFrames('b', [createOrderedFrame(1, 'all-logical-recipients')]);
        const page = await openChainPage();
        page.onAdmittedDo(frame!, leaveRoom);

        page.startReceive(frame!, 'b');
        await settle();

        expect(readOwnReceipts(page, frame!)).toHaveLength(1);
        expect(page.delivered.map(readResourceId)).toEqual(['line-1']);
    });

    it('is handed to the app when the sender left during the wait for a missing predecessor', async () => {
        const [, second] = await createRelayedFrames('b', [createOrderedFrame(1), createOrderedFrame(2)]);
        const page = await openChainPage();

        page.startReceive(second!, 'b');
        await settle();
        expect(page.delivered).toHaveLength(0);
        leaveRoom();
        await advanceUntil(() => page.delivered.length > 0, 250, 120);

        expect(page.delivered.map(readResourceId)).toEqual(['line-2']);
    });

    it('is refused when it arrives after the leave', async () => {
        const [frame] = await createRelayedFrames('b', [createOrderedFrame(1, 'all-logical-recipients')]);
        const page = await openChainPage();
        leaveRoom();

        page.startReceive(frame!, 'b');
        await settle();

        expect(readOwnReceipts(page, frame!)).toHaveLength(0);
        expect(page.delivered).toHaveLength(0);
    });
});

async function openChainPage(): Promise<ConnectedRtcPage> {
    return await openPage({ revision: CURRENT, tree: CHAIN, openPeerIds: ['b', 'd'] });
}

/** The page hears that `a` left the room. */
function leaveRoom(): void {
    setGroupStateSnapshot(toOriginSnapshotAfterLeave(findGroupStateSnapshotByRef(ORIGIN_ROOM)!, 'a'));
}

function readOwnReceipts(page: ConnectedRtcPage, frame: ALMessage): readonly string[] {
    return page.readSent('b').flatMap((message) => {
        const control = parseALControlMessage(message);
        return control?.type === 'ack' && control.payload.ackedMsgId === frame.id.msgId ? [control.payload.status] : [];
    });
}
