import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { removeGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';

import { onAcceptedOverlayChange } from '@shared/repository/overlays-repository.ts';

import { advanceUntil } from '../../shared/advance-until.ts';
import {
    createOriginOverlay,
    ORIGIN_ROOM,
    readCopies,
    toOriginSnapshotAfterLeave,
    writeAcceptedServerOverlay
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectedRtcPage, type ConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    CHAIN,
    createFrame,
    createLayout,
    createOrderedFrame,
    createOriginFrames,
    createRelayedFrames,
    createRoom,
    createServerRoom,
    CURRENT,
    FRAME_TYPE_ID,
    HELD,
    isFrame,
    openPage,
    openPageThatMissedTheReplacement,
    ORIGIN_AT_PAGE,
    receiveBeforeLayout,
    receiveLayout,
    receiveRoom,
    REPLACED_LAYOUT_OVERLAP_MS,
    REPLACING,
    settle
} from './rtc-frame-between-layouts-fixture.ts';

/** What a page hands its app and the page behind it, whichever way the room it lacked reaches it. */
describe('a frame that reaches a page ahead of its room', () => {
    beforeEach(() => {
        // The server clock runs on `performance`; fake-indexeddb completes its requests on `setImmediate`, which stays real.
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('is handed over when a layout arrives while the room is being read for it', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(REPLACING, REPLACING), roomReadAnswered: roomRead.promise };

        await receiveBeforeLayout(page, frame!, 'b');
        await receiveRoom(page);
        await receiveLayout(page, REPLACING);
        await settle();
        page.server.state = createServerRoom(CURRENT, REPLACING);
        roomRead.resolve();
        await settle();

        expect(readHandedOver(page, frame!)).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is delivered without the layout when its author is itself the page\'s neighbour', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: ORIGIN_AT_PAGE, openPeerIds: ['a', 'd'] });
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), isLayoutReadable: false };

        await receiveBeforeLayout(page, frame!, 'a');

        expect(readCopies(page.delivered, frame!)).toBe(1);
    });

    it('is forwarded too when its author is the neighbour and the room arrives before the layout, during a slow read', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: ORIGIN_AT_PAGE, openPeerIds: ['a', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), isLayoutReadable: false, roomReadAnswered: roomRead.promise };

        await receiveBeforeLayout(page, frame!, 'a');
        await receiveRoom(page);
        await settle();
        await page.receiveLayout(createLayout(REPLACING, ORIGIN_AT_PAGE));
        await settle();
        roomRead.resolve();
        await settle();

        expect(readHandedOver(page, frame!)).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is delivered at the end of its slow read when an earlier room arrived in the meantime', async () => {
        const [frame] = await createOriginFrames([createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: ORIGIN_AT_PAGE, openPeerIds: ['a', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), isLayoutReadable: false, roomReadAnswered: roomRead.promise };

        await receiveBeforeLayout(page, frame!, 'a');
        await page.receiveRoom(createRoom({ ...HELD, presenceRevision: HELD.presenceRevision + 1 }, HELD));
        await settle();
        roomRead.resolve();
        await settle();

        expect(readCopies(page.delivered, frame!)).toBe(1);
    });

    it.each(
        [
            { event: 'the page removes the room', lose: () => removeGroupStateSnapshotByRef(ORIGIN_ROOM) },
            {
                event: 'the page is told that it left the room',
                lose: () => setGroupStateSnapshot(toOriginSnapshotAfterLeave(createRoom(HELD, HELD), 'y'))
            }
        ]
    )('is delivered when $event during the read and the read brings the room again', async ({ lose }) => {
        const [frame] = await createOriginFrames([createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: ORIGIN_AT_PAGE, openPeerIds: ['a', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, HELD), roomReadAnswered: roomRead.promise };

        await receiveBeforeLayout(page, frame!, 'a');
        lose();
        await settle();
        roomRead.resolve();
        await settle();

        expect(readCopies(page.delivered, frame!)).toBe(1);
    });

    it('is handed over when the read of the room promotes the layout the page holds planned', async () => {
        const planned = createLayout(REPLACING, CHAIN);
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130', { minSnapshotVersion: HELD.groupRevision })]);
        const room = createRoom(HELD, HELD);
        const page = await openConnectedRtcPage({
            sessionId: 'y',
            room: {
                ...createServerRoom(HELD, REPLACING),
                snapshot: { ...room, group: { ...room.group, acceptedLayoutIdentity: null } },
                planned,
                accepted: null
            },
            openPeerIds: ['b', 'd'],
            replacedLayoutOverlapMs: REPLACED_LAYOUT_OVERLAP_MS,
            typeId: FRAME_TYPE_ID
        });
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), isLayoutReadable: false };

        await receiveBeforeLayout(page, frame!, 'b');

        expect(readHandedOver(page, frame!)).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is handed over when the read of the room fails and the room arrives over the WebSocket, its layout unchanged', async () => {
        const [frame] = await createRelayedFrames('b', [createFrame('frame-130')]);
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, HELD), roomReadAnswered: roomRead.promise };

        await receiveBeforeLayout(page, frame!, 'b');
        roomRead.reject(new Error('The server is stopped.'));
        await settle();
        expect(page.delivered).toEqual([]);
        await receiveRoom(page);
        await settle();

        expect(readHandedOver(page, frame!)).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('is handed over when the layout it lacks arrives while it is being admitted', async () => {
        const [frame] = await createRelayedFrames('b', [createOrderedFrame(1)]);
        const page = await openPageThatMissedTheReplacement();
        await receiveRoom(page);
        const verifyPublicationProof = RtcPublicationProofVerifier.prototype.verifyPublicationProof;
        let verifiedCount = 0;
        // An admission plans the frame between its two verifications, so the layout arrives after a plan without it.
        vi.spyOn(RtcPublicationProofVerifier.prototype, 'verifyPublicationProof').mockImplementation(
            async function (this: RtcPublicationProofVerifier, message, clock) {
                const isVerified = await verifyPublicationProof.call(this, message, clock);
                verifiedCount += 1;
                if (verifiedCount === 2) {
                    writeAcceptedServerOverlay(toScopedOverlayId(ORIGIN_ROOM), createAcceptedOverlay(), defaultRepositoryManager);
                }
                return isVerified;
            }
        );

        await receiveBeforeLayout(page, frame!, 'b');

        expect(page.readAdmissionReasons(frame!)).toEqual(['malformed', 'admitted']);
        expect(readHandedOver(page, frame!)).toEqual({ delivered: 1, forwarded: 1 });
    });

    it('keeps its place in its ordered lane when a later one is admitted first, before the page heard of its layout', async () => {
        const frames = await createRelayedFrames('b', [1, 2, 3, 4].map((seq) => createOrderedFrame(seq)));
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, REPLACING), roomReadAnswered: roomRead.promise };
        frames.slice(0, 3).forEach((frame) => page.startReceive(frame, 'b'));
        await settle();
        await receiveRoom(page);
        const observed = Promise.withResolvers<void>();
        onTestFinished(onAcceptedOverlayChange(async () => await observed.promise));
        const layout = createAcceptedOverlay();
        const otherRoom = { ...ORIGIN_ROOM, groupId: 'other-room' };
        writeAcceptedServerOverlay('other-room', { ...layout, overlayId: 'other-room', groupRef: otherRoom }, defaultRepositoryManager);
        writeAcceptedServerOverlay(toScopedOverlayId(ORIGIN_ROOM), layout, defaultRepositoryManager);

        page.startReceive(frames[3]!, 'b');
        await settle();
        expect(frames.map((frame) => page.readAdmissionReasons(frame).at(-1) === 'admitted')).toEqual([false, false, false, true]);
        observed.resolve();
        roomRead.resolve();
        await settle();

        expect(page.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3, 4]);
    });

    it('is handed over with the 59 others that one neighbour sent during a slow read of the room', async () => {
        const batches = await Promise.all(
            Array.from({ length: 6 }, (_, batch) => createRelayedFrames('b', Array.from({ length: 10 }, (_, index) => createFrame(`frame-${batch}-${index}`))))
        );
        const frames = batches.flat();
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        const roomRead = Promise.withResolvers<void>();
        page.server.state = { ...createServerRoom(CURRENT, HELD), roomReadAnswered: roomRead.promise };

        frames.forEach((frame) => page.startReceive(frame, 'b'));
        await settleUntil(() => frames.every((frame) => page.readAdmissionReasons(frame).length > 0));
        roomRead.resolve();
        await settleUntil(() => page.delivered.length === 60 && page.readSent('d').filter(isFrame).length === 60);

        expect(page.delivered).toHaveLength(60);
        expect(page.readSent('d').filter(isFrame)).toHaveLength(60);
        expect(page.readRoomReadCount()).toBe(1);
    }, 20_000);
});

/** The layout of `REPLACING` as the page `y` holds it. */
function createAcceptedOverlay(): OverlayInfo {
    return {
        ...createOriginOverlay(CHAIN['y']!, CHAIN),
        overlayId: toScopedOverlayId(ORIGIN_ROOM),
        overlayVersion: 4,
        sourceGroupStateCausalRevision: REPLACING
    };
}

function readHandedOver(page: ConnectedRtcPage, frame: ALMessage): Readonly<{ delivered: number; forwarded: number; }> {
    return { delivered: readCopies(page.delivered, frame), forwarded: readCopies(page.readSent('d'), frame) };
}

/** Sixty frames keep the page busy for more polls of its queue workers than one frame does. */
async function settleUntil(isDone: () => boolean): Promise<void> {
    await advanceUntil(isDone, 15, 25);
}
