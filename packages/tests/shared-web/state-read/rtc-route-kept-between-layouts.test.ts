import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { toRtcRouteNeed } from '@shared/multicast/route-need/rtc-route-need.ts';

import { ORIGIN_ROOM, readCopies } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import type { ConnectedRtcPage, RoomServerState } from '../connection/connected-rtc-page-fixture.ts';
import {
    CHAIN,
    CHAIN_BY_G,
    createFrame,
    createLayout,
    createOriginFrames,
    createReceiptedFrame,
    createRelayedFrames,
    createRoom,
    CURRENT,
    EARLIER,
    FRAME_TYPE_ID,
    HELD,
    isFrame,
    LAYOUT_DELAY_MS,
    LAYOUT_VERSION,
    openPage,
    readAcceptedLayoutRevision,
    readResourceId,
    receiveRoom,
    REPLACED_LAYOUT_OVERLAP_MS,
    REPLACING,
    settle,
    type LayoutTree
} from './rtc-frame-between-layouts-fixture.ts';

/**
 * A page keeps the route it holds until the layout its room names has arrived (D1439). The page is `y`; `d` hangs below it
 * in every layout. `g` is a page the held layout serves elsewhere, or by nobody, and the new one hangs below `y`.
 */

const BEFORE_G: LayoutTree = { a: ['b', 'y'], b: ['a', 'g'], d: ['y'], g: ['b'], y: ['a', 'd'] };
const WITH_G: LayoutTree = { a: ['b', 'y'], b: ['a'], d: ['y'], g: ['y'], y: ['a', 'd', 'g'] };

interface OpenBetweenLayoutsInput {
    readonly held: LayoutTree;
    readonly named: LayoutTree;
    readonly openPeerIds: readonly string[];
}

/** The page holds `held`, and its room names a newer layout, `named`, that has not arrived. */
async function openPageBetweenLayouts({ held, named, openPeerIds }: OpenBetweenLayoutsInput): Promise<ConnectedRtcPage> {
    const page = await openPage({ revision: HELD, tree: held, openPeerIds });
    await nameLayout(page, named);
    return page;
}

async function nameLayout(page: ConnectedRtcPage, named: LayoutTree): Promise<void> {
    page.server.state = createServerState(createRoom(CURRENT, REPLACING), createLayout(REPLACING, named));
    await receiveRoom(page);
}

/** The page can read the room, and its layout reaches it only as the server sends it. */
function createServerState(snapshot: GroupSnapshot, layout: RallarOverlayTopologySnapshot): RoomServerState {
    return { snapshot, planned: layout, accepted: layout, isLayoutReadable: false, roomReadAnswered: Promise.resolve() };
}

async function receiveNamedLayout(page: ConnectedRtcPage, named: LayoutTree): Promise<void> {
    await vi.advanceTimersByTimeAsync(LAYOUT_DELAY_MS);
    await page.receiveLayout(createLayout(REPLACING, named));
    await settle();
    expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
}

async function receiveEach(page: ConnectedRtcPage, frames: readonly ALMessage[], fromPeerId: string): Promise<void> {
    for (const frame of frames) {
        page.startReceive(frame, fromPeerId);
        await settle();
    }
}

/** A position of the author's latest-wins track, which no page stores. */
function createPositionFrame(seq: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'player', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { seq },
        options: {
            reliability: 'at-least-once',
            ack: 'none',
            ttlMs: 30_000,
            seq,
            orderingKey: 'player',
            minSnapshotVersion: CURRENT.groupRevision,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } }
        }
    });
}

/** Value `n` of one stream of a live channel, `n` milliseconds newer than value 0. */
function createLiveValue(n: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now() + n,
        senderId: 'a',
        route: { topicId: 'position', resourceId: `value-${n}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { n },
        options: {
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: 30_000,
            minSnapshotVersion: CURRENT.groupRevision,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'player' } } }
        }
    });
}

const NEED = toRtcRouteNeed(ORIGIN_ROOM, { layoutVersion: LAYOUT_VERSION, neededForMs: 5_000 });

const toSeqs = (messages: readonly ALMessage[]): readonly (number | undefined)[] => messages.filter(isFrame).map((message) => message.ordering?.seq);

describe('the route a page holds while the layout its room names has not arrived', () => {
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

    it('carries every live update another page relays, to the app and to the page behind, as it comes', async () => {
        const frames = await createRelayedFrames('b', [1, 2, 3].map(createPositionFrame));
        const page = await openPageBetweenLayouts({ held: CHAIN, named: CHAIN, openPeerIds: ['b', 'd'] });

        await receiveEach(page, frames, 'b');
        const before = { delivered: toSeqs(page.delivered), forwarded: toSeqs(page.readSent('d')) };
        await receiveNamedLayout(page, CHAIN);

        expect(before).toEqual({ delivered: [1, 2, 3], forwarded: [1, 2, 3] });
        expect({ delivered: toSeqs(page.delivered), forwarded: toSeqs(page.readSent('d')) }).toEqual(before);
    });

    it('carries an update that comes straight from its author to the page behind as it comes', async () => {
        const frames = await createOriginFrames([1, 2, 3].map(createPositionFrame));
        const page = await openPageBetweenLayouts({ held: BEFORE_G, named: BEFORE_G, openPeerIds: ['a', 'd'] });

        await receiveEach(page, frames, 'a');

        expect({ delivered: toSeqs(page.delivered), forwarded: toSeqs(page.readSent('d')) })
            .toEqual({ delivered: [1, 2, 3], forwarded: [1, 2, 3] });
    });

    it('leaves a copy of the neighbour that only the named layout gives the page waiting, and takes it in with that layout', async () => {
        const [frame] = await createRelayedFrames('g', [createFrame('by-the-new-neighbour')]);
        const page = await openPage({ revision: EARLIER, tree: CHAIN_BY_G, openPeerIds: ['d', 'g'] });
        page.server.state = createServerState(createRoom(HELD, HELD), createLayout(HELD, CHAIN));
        await receiveRoom(page);
        await page.receiveLayout(createLayout(HELD, CHAIN));
        await settle();
        await page.openPeer('b');
        await vi.advanceTimersByTimeAsync(2 * REPLACED_LAYOUT_OVERLAP_MS);
        await nameLayout(page, CHAIN_BY_G);

        await receiveEach(page, [frame!], 'g');
        const before = readCopies(page.delivered, frame!);
        await receiveNamedLayout(page, CHAIN_BY_G);

        expect(before).toBe(0);
        expect({ delivered: readCopies(page.delivered, frame!), forwarded: readCopies(page.readSent('d'), frame!) })
            .toEqual({ delivered: 1, forwarded: 1 });
    });

    it.each([
        { kind: 'unordered messages', make: () => ['one', 'two', 'three'].map((id) => createFrame(id)) },
        { kind: 'a message that asks for a receipt', make: () => [createReceiptedFrame()] }
    ])('catches up a page that only the named layout hangs below it: $kind', async ({ make }) => {
        const frames = await createOriginFrames(make());
        const page = await openPageBetweenLayouts({ held: BEFORE_G, named: WITH_G, openPeerIds: ['a', 'd'] });
        const readEach = (peerId: string): readonly number[] => frames.map((frame) => readCopies(page.readSent(peerId), frame));
        const once = frames.map(() => 1);

        await receiveEach(page, frames, 'a');
        const before = { d: readEach('d'), delivered: page.delivered.filter(isFrame).length };
        await receiveNamedLayout(page, WITH_G);
        await page.openPeer('g');
        await settle();

        expect(before).toEqual({ d: once, delivered: frames.length });
        expect({ d: readEach('d'), g: readEach('g'), delivered: page.delivered.filter(isFrame).length })
            .toEqual({ d: once, g: once, delivered: frames.length });
    });

    it('catches such a page up on the newest live update, and sends the page behind none twice', async () => {
        const frames = await createOriginFrames([1, 2, 3].map(createPositionFrame));
        const page = await openPageBetweenLayouts({ held: BEFORE_G, named: WITH_G, openPeerIds: ['a', 'd'] });

        await receiveEach(page, frames, 'a');
        await receiveNamedLayout(page, WITH_G);
        await page.openPeer('g');
        await settle();

        expect(toSeqs(page.readSent('d'))).toEqual([1, 2, 3]);
        expect(toSeqs(page.readSent('g')).at(-1)).toBe(3);
        expect(new Set(toSeqs(page.readSent('g'))).size).toBe(toSeqs(page.readSent('g')).length);
    });

    it('catches such a page up on the newest value of a live channel, and sends and shows none twice', async () => {
        const frames = await createOriginFrames([1, 2, 3].map(createLiveValue));
        const page = await openPageBetweenLayouts({ held: BEFORE_G, named: WITH_G, openPeerIds: ['a', 'd'] });
        const readNames = (messages: readonly ALMessage[]): readonly string[] => messages.filter(isFrame).map(readResourceId);

        await receiveEach(page, frames, 'a');
        const before = { shown: readNames(page.delivered), d: readNames(page.readSent('d')) };
        await receiveNamedLayout(page, WITH_G);
        await page.openPeer('g');
        await settle();

        const all = ['value-1', 'value-2', 'value-3'];
        expect(before).toEqual({ shown: all, d: all });
        expect({ shown: readNames(page.delivered), d: readNames(page.readSent('d')) }).toEqual(before);
        expect(readNames(page.readSent('g'))).toEqual(['value-3']);
    });

    it('stays while the room names one layout after another, and the first that arrives takes its place', async () => {
        const frames = await createRelayedFrames('b', [createFrame('one'), createFrame('two')]);
        const page = await openPageBetweenLayouts({ held: CHAIN, named: CHAIN, openPeerIds: ['b', 'd'] });
        const later = { groupRevision: 21, presenceRevision: 14 };
        page.server.state = { ...page.server.state, snapshot: createRoom({ groupRevision: 22, presenceRevision: 15 }, later) };
        await receiveRoom(page);

        await receiveEach(page, frames, 'b');
        const heldInBetween = readAcceptedLayoutRevision();
        await page.receiveLayout(createLayout(later, CHAIN));
        await settle();

        expect(heldInBetween).toEqual(HELD);
        expect(readAcceptedLayoutRevision()).toEqual(later);
        expect(page.readSent('d').filter(isFrame).map(readResourceId)).toEqual(['one', 'two']);
    });

    it('is not given up for an older layout that arrives late', async () => {
        const page = await openPageBetweenLayouts({ held: CHAIN, named: CHAIN, openPeerIds: ['b', 'd'] });

        await page.receiveLayout(createLayout(EARLIER, CHAIN_BY_G));
        await settle();

        expect(readAcceptedLayoutRevision()).toEqual(HELD);
    });

    it('has its neighbours keep that route when the layout stays away, and stops asking once it arrived', async () => {
        const page = await openPageBetweenLayouts({ held: CHAIN, named: CHAIN, openPeerIds: ['b', 'd'] });

        await vi.advanceTimersByTimeAsync(REPLACED_LAYOUT_OVERLAP_MS);
        const asked = [page.readSentRouteNeeds('b'), page.readSentRouteNeeds('d')].map((needs) => needs.length > 0);
        await receiveNamedLayout(page, CHAIN);
        const askedInAll = page.readSentRouteNeeds('b').length;
        await vi.advanceTimersByTimeAsync(10_000);

        expect(asked).toEqual([true, true]);
        expect(page.readSentRouteNeeds('b')).toHaveLength(askedInAll);
    });

    it('is asked for by a neighbour, and the page passes that on to the others of the route', async () => {
        const page = await openPageBetweenLayouts({ held: CHAIN, named: CHAIN, openPeerIds: ['b', 'd'] });

        await page.receiveRouteNeed(NEED, 'd');

        expect(page.readSentRouteNeeds('b')).toEqual([{ ...NEED, neededForMs: 4_900 }]);
        expect(page.readSentRouteNeeds('d')).toEqual([]);
    });
});
