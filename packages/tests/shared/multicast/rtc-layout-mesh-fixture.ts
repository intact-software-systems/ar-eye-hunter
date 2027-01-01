import { expect, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createOriginOverlay,
    createRtcOriginOverlayFixture,
    type RtcOriginOverlayFixture,
    type RtcOriginOverlayFixtureInput
} from './rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/**
 * A room mesh for layout promotions: the origin `a` and a relay pipeline for every other session, joined by the edges
 * open at each, and an exchange that carries every copy over those edges until no edge has a new one.
 */

export type SessionNextHops = Readonly<Record<string, readonly string[]>>;

export interface RoomLayout {
    readonly tree: SessionNextHops;
    readonly version: number;
    /** The room revision the layout is stamped with; absent, the one the fixture's layout was planned from. */
    readonly groupRevision?: number;
}

/** The snapshot naming a layout accepted, and that layout as one session holds it. */
export interface AcceptedLayout {
    readonly snapshot: GroupSnapshot;
    readonly overlay: OverlayInfo;
}

export interface LayoutMeshInput {
    readonly snapshot: GroupSnapshot;
    /** The layout every session starts on, with no layout replaced. */
    readonly initialTree: SessionNextHops;
    /** The origin `a` first; the order of the others is the order the exchange carries their frames in. */
    readonly sessionIds: readonly string[];
    /** The neighbours whose edge is open at `sessionId`. */
    openEdgePeerIds(sessionId: string): readonly string[];
    /** The neighbours of a relay session whose edge is still opening, until `openMeshEdge`; absent, none. */
    openingEdgePeerIds?(sessionId: string): readonly string[];
    /** Every copy one exchange may carry before the test fails: a loop that does not stop exceeds it. */
    readonly copyBudget: number;
    /** The served overlap at every relay session; absent, the served default of 15 s. */
    readonly replacedLayoutOverlapMs?: number;
    /** The clock of the origin's send quota; absent, the test's. */
    readonly originQuotaNow?: () => number;
    /** The durable inbound pair of each relay session it names; absent, every relay keeps an in-memory pair. */
    readonly inboundStoresBySessionId?: Readonly<Record<string, ALInboundRuntimeStores>>;
    /** The durable outbound pair of the origin; absent, an in-memory pair of its own. */
    readonly originStores?: RtcOriginOverlayFixtureInput['stores'];
    /** Told every settlement of the origin; absent, the origin only records it. */
    readonly onOriginSettlement?: RtcOriginOverlayFixtureInput['onSettlement'];
}

export interface LayoutMesh {
    readonly snapshot: GroupSnapshot;
    readonly origin: RtcOriginOverlayFixture;
    readonly peers: ReadonlyMap<string, RtcRelayOverlayFixture>;
    readonly edges: ReadonlyMap<string, readonly string[]>;
    /** How many frames of each directed edge the exchange already carried. */
    readonly carriedCounts: Map<string, number>;
    readonly copyBudget: number;
}

export interface TransportCopy {
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly message: ALMessage;
    /** The clock when the exchange took the copy off its edge. */
    readonly carriedAtMs: number;
}

/** One re-plan promotes the layout one version past the initial one. */
const PROMOTED_LAYOUT_VERSION = 2;

export const DIAMOND_SESSION_IDS = ['a', 'b', 'c', 'd', 'e'];

/** `d` has two parents during the overlap: `b` in the replaced layout, `c` in the promoted one; `e` hangs below `d`. */
export const DIAMOND_PREVIOUS: SessionNextHops = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b', 'e'], e: ['d'] };
export const DIAMOND_PROMOTED: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c', 'e'], e: ['d'] };

/** The chain `a`, `b`, `c`, `d` re-planned to `a`, `c`, `d`, `b`: every edge but `c`-`d` is new, and `a`-`b`, `b`-`c` are dropped. */
export const CHAIN_PREVIOUS: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b', 'd'], d: ['c'] };
export const CHAIN_PROMOTED: SessionNextHops = { a: ['c'], b: ['d'], c: ['a', 'd'], d: ['b', 'c'] };

export function toPromotedLayout(tree: SessionNextHops): RoomLayout {
    return { tree, version: PROMOTED_LAYOUT_VERSION };
}

/** A re-plan keeps the causal revision the fixture's layout was planned from: only the layout version moves. */
export function toAcceptedLayout(snapshot: GroupSnapshot, layout: RoomLayout, sessionId: string): AcceptedLayout {
    const revision = { groupRevision: layout.groupRevision ?? 1, presenceRevision: 1 };
    return {
        snapshot: {
            ...snapshot,
            group: {
                ...snapshot.group,
                acceptedLayoutIdentity: { ...revision, version: layout.version, state: 'active' }
            }
        },
        overlay: {
            ...createOriginOverlay(layout.tree[sessionId] ?? [], layout.tree),
            sourceGroupStateCausalRevision: revision,
            overlayVersion: layout.version
        }
    };
}

/** Every edge of every layout given is open at `sessionId`, as early dial leaves them. */
export function toOpenEdgePeerIds(sessionId: string, trees: readonly SessionNextHops[]): readonly string[] {
    return [...new Set(trees.flatMap((tree) => tree[sessionId] ?? []))];
}

export function createLayoutMesh(input: LayoutMeshInput): LayoutMesh {
    const { snapshot, initialTree } = input;
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: initialTree.a ?? [],
        nextHopsBySessionId: initialTree,
        quotaNow: input.originQuotaNow,
        stores: input.originStores,
        onSettlement: input.onOriginSettlement
    });
    origin.ready.peerIds = input.openEdgePeerIds('a');
    const edges = new Map<string, readonly string[]>([['a', origin.ready.peerIds]]);
    const peers = new Map<string, RtcRelayOverlayFixture>();
    for (const sessionId of input.sessionIds.filter((peerId) => peerId !== 'a')) {
        const openingPeerIds = input.openingEdgePeerIds?.(sessionId) ?? [];
        const neighbourPeerIds = [...new Set([...input.openEdgePeerIds(sessionId), ...openingPeerIds])];
        const initialOverlay = createOriginOverlay(initialTree[sessionId] ?? [], initialTree);
        const inboundStores = input.inboundStoresBySessionId?.[sessionId];
        peers.set(
            sessionId,
            createRtcRelayOverlayFixture({
                selfPeerId: sessionId,
                snapshot,
                neighbourPeerIds,
                openingPeerIds,
                initialOverlay,
                inboundStores,
                replacedLayoutOverlapMs: input.replacedLayoutOverlapMs,
                overlayIds: ['room', toScopedOverlayId(snapshot.group)]
            })
        );
        edges.set(sessionId, neighbourPeerIds);
    }
    return { snapshot, origin, peers, edges, carriedCounts: new Map(), copyBudget: input.copyBudget };
}

/** Opens the edge between two relay sessions at both ends. */
export async function openMeshEdge(mesh: LayoutMesh, leftPeerId: string, rightPeerId: string): Promise<void> {
    await mesh.peers.get(leftPeerId)!.openEdge(rightPeerId);
    await mesh.peers.get(rightPeerId)!.openEdge(leftPeerId);
}

/** `sessionId` takes the snapshot naming `layout` accepted, then `layout` itself. */
export function acceptMeshLayout(mesh: LayoutMesh, sessionId: string, layout: RoomLayout): void {
    const accepted = toAcceptedLayout(mesh.snapshot, layout, sessionId);
    if (sessionId === 'a') {
        mesh.origin.groups.accept('room', accepted.snapshot);
        mesh.origin.acceptOverlay(accepted.overlay);
        return;
    }
    const peer = mesh.peers.get(sessionId)!;
    peer.acceptSnapshot(accepted.snapshot);
    peer.acceptOverlay(accepted.overlay);
}

/**
 * Carries every new frame over every open edge, in the order of the mesh's sessions, until no edge has one. A frame
 * that reaches the origin is a control it accepts, or a copy it only records. More than the budget fails the test.
 */
export async function exchangeUntilQuiet(mesh: LayoutMesh): Promise<readonly TransportCopy[]> {
    const carried: TransportCopy[] = [];
    for (let moved = true; moved;) {
        moved = false;
        for (const [fromPeerId, toPeerIds] of mesh.edges) {
            for (const toPeerId of toPeerIds) {
                const key = `${fromPeerId}>${toPeerId}`;
                const sent = await readEdge(mesh, fromPeerId, toPeerId);
                const fresh = sent.slice(mesh.carriedCounts.get(key) ?? 0);
                mesh.carriedCounts.set(key, sent.length);
                for (const sentMessage of fresh) {
                    const copy = { fromPeerId, toPeerId, message: sentMessage, carriedAtMs: Date.now() };
                    carried.push(copy);
                    expect(carried.length, 'the exchange stops within its copy budget').toBeLessThanOrEqual(mesh.copyBudget);
                    await carry(mesh, copy);
                    moved = true;
                }
            }
        }
    }
    return carried;
}

/** How long an exchange lets pass, the clock step between its rounds, and where it appends what it carries. */
export interface MeshExchangeInput {
    readonly totalMs: number;
    readonly stepMs: number;
    readonly carried: TransportCopy[];
}

/** Exchanges, then lets `totalMs` pass in 500 ms steps, exchanging after each, and returns everything carried. */
export async function exchangeOver(mesh: LayoutMesh, totalMs: number): Promise<readonly TransportCopy[]> {
    const carried: TransportCopy[] = [];
    await exchangeInto(mesh, { totalMs, stepMs: 500, carried });
    return carried;
}

/** Exchanges, then lets `totalMs` pass in steps of `stepMs`, exchanging after each, and appends everything carried. */
export async function exchangeInto(mesh: LayoutMesh, input: MeshExchangeInput): Promise<void> {
    input.carried.push(...await exchangeUntilQuiet(mesh));
    for (let elapsedMs = 0; elapsedMs < input.totalMs; elapsedMs += input.stepMs) {
        await vi.advanceTimersByTimeAsync(input.stepMs);
        input.carried.push(...await exchangeUntilQuiet(mesh));
    }
}

/** The clock window a read of carried copies looks in: from `fromMs`, up to and not including `untilMs`. */
export interface CarriedWindow {
    readonly fromMs: number;
    readonly untilMs: number;
}

export const WHOLE_EXCHANGE: CarriedWindow = { fromMs: Number.NEGATIVE_INFINITY, untilMs: Number.POSITIVE_INFINITY };

/** The edges that carried `message`'s copies inside `window`, each once, in carrying order. */
export function readCarryingEdges(
    carried: readonly TransportCopy[],
    message: ALMessage,
    window: CarriedWindow
): readonly string[] {
    const edges = carried
        .filter((copy) => copy.message.id.msgId === message.id.msgId && copy.carriedAtMs >= window.fromMs && copy.carriedAtMs < window.untilMs)
        .map((copy) => `${copy.fromPeerId}>${copy.toPeerId}`);
    return [...new Set(edges)];
}

/** How many copies of `messages` the exchange carried to `peerId`. */
export function readCopyCountTo(carried: readonly TransportCopy[], peerId: string, messages: readonly ALMessage[]): number {
    const msgIds = new Set(messages.map((message) => message.id.msgId));
    return carried.filter((copy) => copy.toPeerId === peerId && msgIds.has(copy.message.id.msgId)).length;
}

/** The relay `b` with the leaves `c` and `d`; the room session `u` has no row, so no layout places it. */
export const UNPLACED_U: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };

/** The newer layout: `u` a leaf of the relay `b` beside `c` and `d`. */
export const U_BELOW_B: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd', 'u'], c: ['b'], d: ['b'], u: ['b'] };

export const LATE_PLACED_U_SESSION_IDS = ['a', 'b', 'c', 'd', 'u'];

/** The mesh of `snapshot` on `UNPLACED_U`, with every edge of `U_BELOW_B` open too. */
export function createLatePlacedUMesh(
    snapshot: GroupSnapshot,
    inboundStoresBySessionId?: LayoutMeshInput['inboundStoresBySessionId']
): LayoutMesh {
    return createLayoutMesh({
        snapshot,
        initialTree: UNPLACED_U,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [UNPLACED_U, U_BELOW_B]),
        copyBudget: 400,
        inboundStoresBySessionId
    });
}

async function readEdge(mesh: LayoutMesh, fromPeerId: string, toPeerId: string): Promise<readonly ALMessage[]> {
    return fromPeerId === 'a'
        ? mesh.origin.channels[toPeerId]?.sent ?? []
        : await mesh.peers.get(fromPeerId)!.readSent(toPeerId);
}

async function carry(mesh: LayoutMesh, copy: TransportCopy): Promise<void> {
    if (copy.toPeerId !== 'a') {
        await mesh.peers.get(copy.toPeerId)!.receive(copy.message, copy.fromPeerId);
        return;
    }
    if (parseALControlMessage(copy.message) !== undefined) {
        await mesh.origin.manager.acceptControlMessage(copy.message);
    }
}

export function readAdmissionReasons(peer: RtcRelayOverlayFixture, message: ALMessage): readonly string[] {
    return peer.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === message.id.msgId ? [event.reason] : []);
}
