import { vi } from 'vitest';

import { adoptGroupSnapshotsFromHeartbeat } from '@shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { findGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { findAcceptedOverlayById } from '@shared/repository/overlays-repository.ts';

import { advanceSettlingWebCrypto, advanceUntil } from '../../shared/advance-until.ts';
import {
    createOriginLatestWinsFrame,
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    ORIGIN_ROOM
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from '../../shared/multicast/rtc-relay-overlay-fixture.ts';
import { openConnectedRtcPage, type ConnectedRtcPage, type RoomServerState } from '../connection/connected-rtc-page-fixture.ts';

/**
 * A page whose WebSocket is down while the room's layout is replaced. A frame of the new state reaches it over RTC
 * before the room does: reading the room by HTTP names the layout that replaces the one the page holds, and that layout
 * arrives a moment later over the WebSocket.
 *
 * The chain is `a` (origin), `b` (relay), `y` (the page), `d` (the page behind it). `g` is another session of the room.
 */

export type LayoutTree = RallarOverlayTopologySnapshot['nextHopsBySessionId'];

export const SESSION_IDS = ['a', 'b', 'd', 'g', 'y'];
export const CHAIN: LayoutTree = { a: ['b', 'g'], b: ['a', 'y'], d: ['y'], g: ['a'], y: ['b', 'd'] };
/** The layout before the chain, in which `g` was the page's neighbour. */
export const CHAIN_BY_G: LayoutTree = { a: ['b', 'g'], b: ['a'], d: ['y'], g: ['a', 'y'], y: ['d', 'g'] };
/** A layout in which the origin is itself the page's neighbour. */
export const ORIGIN_AT_PAGE: LayoutTree = { a: ['g', 'y'], b: ['g'], d: ['y'], g: ['a', 'b'], y: ['a', 'd'] };

export const EARLIER: GroupStateCausalRevision = { groupRevision: 17, presenceRevision: 10 };
export const HELD: GroupStateCausalRevision = { groupRevision: 18, presenceRevision: 11 };
export const REPLACING: GroupStateCausalRevision = { groupRevision: 20, presenceRevision: 13 };
export const CURRENT: GroupStateCausalRevision = { groupRevision: 21, presenceRevision: 14 };
export const LATER: GroupStateCausalRevision = { groupRevision: 22, presenceRevision: 15 };

export const FRAME_TYPE_ID = 'position.frame.v1';
/** How long after the frame the replacing layout reached the page in the observed run. */
export const LAYOUT_DELAY_MS = 220;
/** The step in which the page's queue workers are given time to poll. */
const STEP_MS = 15;
const STEP_LIMIT = 40;
const SETTLE_STEPS = 8;
/** The served overlap in which a page still admits the neighbours of the layout it replaced. */
export const REPLACED_LAYOUT_OVERLAP_MS = 1_000;

/** `message` reaches the page, which reads the room for it; the read does not bring the layout the room names. */
export async function receiveBeforeLayout(page: ConnectedRtcPage, message: ALMessage, fromPeerId: string): Promise<void> {
    page.startReceive(message, fromPeerId);
    await settle();
}

/** A heartbeat's answer reaches the page: the room as the page holds it, each session's lease moved on. */
export function renewRoomLeases(): void {
    const held = findGroupStateSnapshotByRef(ORIGIN_ROOM)!;
    const activeSessions = held.activeSessions.map((session) => ({
        ...session,
        lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs + 1,
        expiresAtEpochMs: session.expiresAtEpochMs + 1
    }));
    adoptGroupSnapshotsFromHeartbeat([held], [{ ...held, activeSessions }]);
}

/** A session joins or leaves elsewhere in the room: its snapshot moves on, and the layout it names stays the same. */
export function changeRoomPresence(): void {
    const held = findGroupStateSnapshotByRef(ORIGIN_ROOM)!;
    const revision = { ...held.causalRevision, presenceRevision: held.causalRevision.presenceRevision + 1 };
    setGroupStateSnapshot({
        ...held,
        causalRevision: revision,
        group: { ...held.group, snapshotVersion: held.group.snapshotVersion + 1, presenceVersion: revision.presenceRevision }
    });
}

export async function receiveReplacingLayout(page: ConnectedRtcPage): Promise<void> {
    await vi.advanceTimersByTimeAsync(LAYOUT_DELAY_MS);
    await receiveLayout(page, REPLACING);
    await settle();
}

/** Returns as soon as the page holds the layout of `revision`, which it received over its WebSocket, accepted. */
export async function receiveLayout(page: ConnectedRtcPage, revision: GroupStateCausalRevision): Promise<void> {
    await page.receiveLayout(createLayout(revision, CHAIN));
    await advanceUntil(() => readAcceptedLayoutRevision()?.groupRevision === revision.groupRevision, STEP_MS, STEP_LIMIT);
}

/** Returns as soon as the page holds the room the server holds, which it received over its WebSocket. */
export async function receiveRoom(page: ConnectedRtcPage): Promise<void> {
    const { snapshot } = page.server.state;
    await page.receiveRoom(snapshot);
    await advanceUntil(() => findGroupStateSnapshotByRef(ORIGIN_ROOM)?.group.snapshotVersion === snapshot.group.snapshotVersion, STEP_MS, STEP_LIMIT);
}

/** Runs everything that follows from what the page received, for `SETTLE_STEPS` of its queue workers' polls. */
export async function settle(): Promise<void> {
    await advanceUntil(() => false, STEP_MS, SETTLE_STEPS);
}

export function readAcceptedLayoutRevision(): GroupStateCausalRevision | undefined {
    return findAcceptedOverlayById(toScopedOverlayId(ORIGIN_ROOM))?.sourceGroupStateCausalRevision;
}

export function readResourceId(message: ALMessage): string {
    return message.route.resourceId;
}

/**
 * The page holds the layout of `HELD`, in which `b` is no neighbour of it any more; its room names the chain, which names
 * `b` again and has not arrived. A frame from `b`, whose connection is still open, waits for the chain, although the page
 * routes over the layout it holds until then (D1439).
 */
export async function openPageAwaitingTheChain(openPeerIds: readonly string[] = ['b', 'd']): Promise<ConnectedRtcPage> {
    const page = await openPage({ revision: EARLIER, tree: CHAIN, openPeerIds });
    await replaceLayoutPastOverlap(page, CHAIN_BY_G, ['g']);
    page.server.state = createServerRoom(CURRENT, REPLACING);
    await receiveRoom(page);
    return page;
}

/**
 * The page takes the layout of `HELD`, whose new neighbours `opensPeerIds` it connects to, and stops admitting the
 * neighbours of the one it held before.
 */
export async function replaceLayoutPastOverlap(
    page: ConnectedRtcPage,
    tree: LayoutTree,
    opensPeerIds: readonly string[] = []
): Promise<void> {
    const layout = createLayout(HELD, tree);
    page.server.state = { ...createServerRoom(HELD, HELD), planned: layout, accepted: layout };
    await receiveRoom(page);
    await page.receiveLayout(layout);
    await settle();
    for (const peerId of opensPeerIds) {
        await page.openPeer(peerId);
    }
    await vi.advanceTimersByTimeAsync(REPLACED_LAYOUT_OVERLAP_MS);
}

export function readNackedMsgIds(page: ConnectedRtcPage, peerId: string): readonly string[] {
    return page.readSent(peerId).flatMap((message) => {
        const control = parseALControlMessage(message);
        return control?.type === 'nack' ? [control.payload.msgId] : [];
    });
}

export function isFrame(message: ALMessage): boolean {
    return message.payload.typeId === FRAME_TYPE_ID;
}

export interface OpenPageInput {
    /** The revision of the room the page connects to, and of its layout. */
    readonly revision: GroupStateCausalRevision;
    readonly tree: LayoutTree;
    readonly openPeerIds: readonly string[];
}

export async function openPage({ revision, tree, openPeerIds }: OpenPageInput): Promise<ConnectedRtcPage> {
    const layout = createLayout(revision, tree);
    return await openConnectedRtcPage({
        sessionId: 'y',
        room: { snapshot: createRoom(revision, revision), planned: layout, accepted: layout, isLayoutReadable: true, roomReadAnswered: Promise.resolve() },
        openPeerIds,
        replacedLayoutOverlapMs: REPLACED_LAYOUT_OVERLAP_MS,
        typeId: FRAME_TYPE_ID
    });
}

export function createServerRoom(
    revision: GroupStateCausalRevision,
    layoutRevision: GroupStateCausalRevision,
    sessionIds: readonly string[] = SESSION_IDS
): RoomServerState {
    const layout = createLayout(layoutRevision, CHAIN);
    return {
        snapshot: createRoom(revision, layoutRevision, sessionIds),
        planned: layout,
        accepted: layout,
        isLayoutReadable: true,
        roomReadAnswered: Promise.resolve()
    };
}

export function createRoom(
    revision: GroupStateCausalRevision,
    layoutRevision: GroupStateCausalRevision,
    sessionIds: readonly string[] = SESSION_IDS
): GroupSnapshot {
    const snapshot = createOriginSnapshot(sessionIds, revision.groupRevision);
    return {
        ...snapshot,
        causalRevision: revision,
        group: {
            ...snapshot.group,
            presenceVersion: revision.presenceRevision,
            acceptedLayoutIdentity: { ...layoutRevision, version: LAYOUT_VERSION, state: 'active' }
        }
    };
}

export const LAYOUT_VERSION = 4;

export function createLayout(revision: GroupStateCausalRevision, tree: LayoutTree): RallarOverlayTopologySnapshot {
    return {
        sourceGroupStateCausalRevision: revision,
        state: 'active',
        overlayId: toScopedOverlayId(ORIGIN_ROOM),
        groupRef: ORIGIN_ROOM,
        name: 'Room',
        topology: 'tree',
        activeSessionIds: SESSION_IDS,
        nextHopsBySessionId: tree,
        degreeLimit: 5,
        version: LAYOUT_VERSION,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1
    };
}

/** A best-effort frame of the origin `a`, sent on the room's current state. */
export function createFrame(resourceId: string, options: { readonly ttlMs?: number; readonly minSnapshotVersion?: number; } = {}): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { resourceId },
        options: { reliability: 'best-effort', ack: 'none', ttlMs: 30_000, minSnapshotVersion: CURRENT.groupRevision, ...options }
    });
}

export function createReceiptedFrame(): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'line', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: {},
        options: {
            reliability: 'at-least-once',
            ack: 'all-logical-recipients',
            ttlMs: 30_000,
            minSnapshotVersion: CURRENT.groupRevision
        }
    });
}

export function createOrderedFrame(seq: number, ack: 'none' | 'all-logical-recipients' = 'none'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `line-${seq}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { seq },
        options: {
            reliability: 'at-least-once',
            ack,
            ttlMs: 30_000,
            seq,
            orderingKey: 'chat',
            minSnapshotVersion: CURRENT.groupRevision
        }
    });
}

export function createTrackFrame(seq: number): ALMessage {
    const frame = createOriginLatestWinsFrame(seq, 'none');
    if (frame.targets?.mode !== 'multicast') {
        throw new TypeError('A track frame of the origin is a room multicast.');
    }
    return { ...frame, targets: { ...frame.targets, minSnapshotVersion: CURRENT.groupRevision } };
}

/** Fewer than the 20 frames that one relay fixture sends on. */
const RELAY_FIXTURE_FRAMES = 16;

/** The copies of the origin's `messages` that `relayPeerId` sends the page `y`. */
export async function createRelayedFrames(relayPeerId: 'b' | 'g', messages: readonly ALMessage[]): Promise<readonly ALMessage[]> {
    const copies: ALMessage[] = [];
    for (let start = 0; start < messages.length; start += RELAY_FIXTURE_FRAMES) {
        const relay = await createRelayHolding(relayPeerId, messages.slice(start, start + RELAY_FIXTURE_FRAMES));
        copies.push(...await relay.readSent('y'));
    }
    return copies;
}

/** The relay `relayPeerId`, which is on the room's current state and has sent the page `y` its copies of `messages`. */
export async function createRelayHolding(relayPeerId: 'b' | 'g', messages: readonly ALMessage[]): Promise<RtcRelayOverlayFixture> {
    const snapshot = createOriginSnapshot(SESSION_IDS, CURRENT.groupRevision);
    const origin = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: [relayPeerId] });
    const overlayId = toScopedOverlayId(ORIGIN_ROOM);
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: relayPeerId,
        snapshot,
        neighbourPeerIds: ['a', 'y'],
        initialOverlay: { ...createOriginOverlay(['a', 'y'], relayPeerId === 'b' ? CHAIN : CHAIN_BY_G), overlayId },
        overlayIds: [overlayId]
    });
    for (const message of messages) {
        await enqueueAndDrain(origin.manager, message);
    }
    // The origin fixture names its layout by the bare room id; a browser names it by the scoped id the page keeps it under.
    const originCopies = origin.channels[relayPeerId]!.sent.map((copy) => ({ ...copy, forwarding: { ...copy.forwarding, overlayId } }));
    await relay.receiveEach(originCopies, 'a');
    return relay;
}

/** The copies of the origin's `messages` that `a` itself sends the page `y`, one of its neighbours in `ORIGIN_AT_PAGE`. */
export async function createOriginFrames(messages: readonly ALMessage[]): Promise<readonly ALMessage[]> {
    const snapshot = createOriginSnapshot(SESSION_IDS, CURRENT.groupRevision);
    const origin = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['y'] });
    for (const message of messages) {
        await enqueueAndDrain(origin.manager, message);
    }
    const overlayId = toScopedOverlayId(ORIGIN_ROOM);
    return origin.channels['y']!.sent.map((copy) => ({ ...copy, forwarding: { ...copy.forwarding, overlayId } }));
}

export interface RelayExchange {
    readonly page: ConnectedRtcPage;
    readonly relay: RtcRelayOverlayFixture;
    /** How many messages have crossed each way. */
    readonly carried: { toPage: number; toRelay: number; };
}

/** Carries what the relay `b` and the page send each other, as it is sent, for `elapsedMs`. */
export async function exchangeWithRelay({ page, relay, carried }: RelayExchange, elapsedMs: number): Promise<void> {
    for (let elapsed = 0; elapsed < elapsedMs; elapsed += STEP_MS) {
        for (const copy of (await relay.readSent('y')).slice(carried.toPage)) {
            carried.toPage += 1;
            page.startReceive(copy, 'b');
        }
        for (const control of page.readSent('b').slice(carried.toRelay)) {
            carried.toRelay += 1;
            await relay.receive(control, 'y');
        }
        await advanceSettlingWebCrypto(STEP_MS);
    }
}
