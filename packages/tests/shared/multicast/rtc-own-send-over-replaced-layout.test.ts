import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { toGroupPresencePublicationKey } from '@shared/api/group-presence/to-group-presence-publication-key.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createAvailablePublicationCryptoFixture } from '../signature/publication-crypto-fixtures.ts';
import { createRtcGrantedTopicsFixture } from './rtc-granted-topic-reader-fixtures.ts';
import { CHAIN_PREVIOUS, toAcceptedLayout, toPromotedLayout, type AcceptedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    readCopies,
    SERVED_REPLACED_LAYOUT_OVERLAP_MS,
    toOriginSnapshotAfterLeave,
    toOriginSnapshotWhileDraining,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';
import { createPublicationRoomSnapshot, PUBLICATION_TOPIC_ID, PUBLISH_ONLY, SUBSCRIBE_ONLY } from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture, type RtcRelayOverlayFixtureInput } from './rtc-relay-overlay-fixture.ts';

/**
 * A group snapshot names a newer accepted layout before that layout arrives. The page `a` keeps the layout it holds until
 * then, with no fixed end (D1439): its own volatile room send goes out over it, to the sessions of the newest room state.
 * A durable one waits for the layout that arrives, which may place a session the held one does not.
 */

const OVERLAY_ID = toScopedOverlayId(ORIGIN_ROOM);
const SESSION_IDS = ['a', 'b', 'c', 'd'];

/** `a` hangs `b` and `c`; `d` is behind `c`. */
const HELD: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c'] };
/** `a` keeps `b` and drops `c`. */
const NAMED: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b', 'd'], d: ['c'] };

/** `c` has just joined: the held layout has no place for it, and the named one hangs it below `a`. */
const JOINER_CASE: OpenPageInput = {
    sessionIds: ['a', 'b', 'c'],
    held: { a: ['b'], b: ['a'] },
    named: { a: ['b', 'c'], b: ['a'], c: ['a'] }
};

interface PageBetweenLayouts {
    readonly page: RtcRelayOverlayFixture;
    readonly named: AcceptedLayout;
}

interface OpenPage extends PageBetweenLayouts {
    /** Hands the page the snapshot that names the new layout, which has not arrived. */
    readonly nameLayout: () => void;
}

interface OpenPageInput {
    readonly held?: SessionNextHops;
    readonly named?: SessionNextHops;
    readonly sessionIds?: readonly string[];
    readonly openPeerIds?: readonly string[];
    /** The neighbours whose channel is still opening. */
    readonly openingPeerIds?: readonly string[];
    readonly snapshot?: GroupSnapshot;
    readonly pageInput?: Pick<RtcRelayOverlayFixtureInput, 'grantedTopics' | 'publicationCrypto' | 'qosProvider'>;
}

/** The page `a` holding the layout its room names. */
function openPage(
    {
        held = HELD,
        named: tree = NAMED,
        sessionIds = SESSION_IDS,
        openPeerIds = ['b', 'c'],
        openingPeerIds = [],
        snapshot = createOriginSnapshot(sessionIds, 4),
        pageInput
    }: OpenPageInput
): OpenPage {
    const page = createRtcRelayOverlayFixture({
        ...pageInput,
        selfPeerId: 'a',
        snapshot,
        neighbourPeerIds: [...openPeerIds, ...openingPeerIds],
        openingPeerIds,
        initialOverlay: createOriginOverlay(held.a ?? [], held),
        overlayIds: [OVERLAY_ID]
    });
    const named = toAcceptedLayout(snapshot, toPromotedLayout(tree), 'a');
    return { page, named, nameLayout: () => page.acceptSnapshotBeforeLayout(named.snapshot) };
}

/** The page `a` once a snapshot named the new layout, which has not arrived. */
function openPageBetweenLayouts(input: OpenPageInput = {}): PageBetweenLayouts {
    const { page, named, nameLayout } = openPage(input);
    nameLayout();
    return { page, named };
}

interface UpdateOptions {
    readonly durability?: 'volatile' | 'local-outbox';
    readonly ack?: 'none' | 'hop' | 'receiver';
}

function createUpdate(resourceId: string, { durability = 'volatile', ack = 'none' }: UpdateOptions = {}): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { resourceId },
        options: {
            reliability: ack === 'none' ? 'best-effort' : 'at-least-once',
            ack: ack === 'hop' ? 'none' : ack,
            ttlMs: 30_000,
            qos: { durability: { algo: durability }, ...(ack === 'hop' ? { ack: { algo: ack } } : {}) }
        }
    });
}

async function readCopiesTo(page: RtcRelayOverlayFixture, message: ALMessage): Promise<Readonly<Record<'b' | 'c', number>>> {
    return { b: readCopies(await page.readSent('b'), message), c: readCopies(await page.readSent('c'), message) };
}

/** How every attempt so far ended. */
function readAttemptOutcomes(page: RtcRelayOverlayFixture): ReadonlySet<string> {
    return new Set(page.outboundSettlements.flatMap((settled) => settled.kind === 'attempt-settled' ? [settled.outcome] : []));
}

function withoutMember(room: GroupSnapshot, principalId: string): GroupSnapshot {
    return { ...room, members: room.members.filter((member) => member.principalId !== principalId) };
}

function withExpiredSession(room: GroupSnapshot, sessionId: string): GroupSnapshot {
    return {
        ...room,
        activeSessions: room.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, expiresAtEpochMs: Date.now() } : session)
    };
}

describe('an own room send over rtc while the layout the room names has not arrived', () => {
    useFakeClock();

    it.each(['none', 'receiver'] as const)('a volatile send (ack %s) reaches every neighbour of the held layout once', async (ack) => {
        const { page } = openPageBetweenLayouts();
        const update = createUpdate('update', { ack });

        const result = await page.enqueue(update);

        expect(result.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 2 });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it('states a neighbour of the held layout it does not reach', async () => {
        const { page } = openPageBetweenLayouts({ openPeerIds: ['b'] });

        const result = await page.enqueue(createUpdate('closed-neighbour'));

        expect(result.hopAcceptance).toEqual({ acceptedPeerIds: ['b'], refusedPeerIds: ['c'] });
    });

    it.each(['none', 'hop', 'receiver'] as const)('keeps the copy (ack %s) for a neighbour of the held layout until its channel opens', async (ack) => {
        const { page } = openPageBetweenLayouts({ openPeerIds: ['b'], openingPeerIds: ['c'] });
        const update = createUpdate('late-neighbour', { ack });

        const result = await page.enqueue(update);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 0 });
        await page.openEdge('c');
        await vi.advanceTimersByTimeAsync(500);

        expect(result.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 2 });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it('goes out stored from a page that is leaving, which the layout planned without it never reaches', async () => {
        const { page, named } = openPageBetweenLayouts();
        page.acceptSnapshotBeforeLayout(toOriginSnapshotWhileDraining(named.snapshot, 'a'));
        const update = createUpdate('leaving', { durability: 'local-outbox' });

        await page.enqueue(update);
        await vi.advanceTimersByTimeAsync(100);

        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it('goes out while a second snapshot names a still newer layout, over the held one', async () => {
        const { page, named } = openPageBetweenLayouts();
        vi.setSystemTime(Date.now() + 400);
        page.acceptSnapshotBeforeLayout(
            toAcceptedLayout(named.snapshot, { tree: NAMED, version: 3 }, 'a').snapshot
        );
        const update = createUpdate('second-change');

        await page.enqueue(update);

        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it('goes out over the held layout although the named one has not come for four overlaps', async () => {
        const { page } = openPageBetweenLayouts();
        vi.setSystemTime(Date.now() + 4 * SERVED_REPLACED_LAYOUT_OVERLAP_MS);
        const update = createUpdate('late');

        const result = await page.enqueue(update);

        expect(result.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 2 });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it.each([
        ['whose member was removed', (room: GroupSnapshot) => withoutMember(room, 'c')],
        ['whose session left', (room: GroupSnapshot) => toOriginSnapshotAfterLeave(room, 'c')],
        ['whose session expired', (room: GroupSnapshot) => withExpiredSession(room, 'c')]
    ])('sends nothing to a neighbour %s, and still reaches the other', async (_case, change) => {
        const { page, named } = openPageBetweenLayouts();
        page.acceptSnapshot(change(named.snapshot));
        const update = createUpdate('removed');

        const result = await page.enqueue(update);

        expect(result.message.targets).toMatchObject({ mode: 'multicast', recipientPeerIds: ['b', 'd'] });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 0 });
    });

    it('sends nothing to a neighbour removed between the admission and the attempt', async () => {
        const { page, named } = openPageBetweenLayouts();
        const update = createUpdate('removed-meanwhile');

        const result = await page.enqueue(update);
        page.acceptSnapshot(withExpiredSession(named.snapshot, 'c'));

        expect(result.verdict).toMatchObject({ kind: 'admitted', queuedAttempts: 2 });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 0 });
    });

    it('sends nothing once the page itself left the room', async () => {
        const { page, named } = openPageBetweenLayouts();
        page.acceptSnapshot(toOriginSnapshotAfterLeave(named.snapshot, 'a'));
        const update = createUpdate('left');

        const result = await page.enqueue(update);

        expect(result.verdict).toMatchObject({ kind: 'refused', reason: 'unauthorized' });
        expect(await readCopiesTo(page, update)).toEqual({ b: 0, c: 0 });
    });

    it.each<readonly [string, (room: GroupSnapshot) => GroupSnapshot]>([
        ['archived', (room) => ({ ...room, group: { ...room.group, status: 'archived', archived: room.group.updated, deleted: null } })],
        ['halted', (room) => ({ ...room, group: { ...room.group, transportState: 'halted' } })],
        ['without an accepted layout', (room) => ({ ...room, group: { ...room.group, acceptedLayoutIdentity: null } })]
    ])('sends nothing in a room %s although the page still has its layout', async (_case, change) => {
        const { page, named } = openPageBetweenLayouts();
        page.acceptSnapshot(change(named.snapshot));
        const update = createUpdate('closed');

        await page.enqueue(update);

        expect(await readCopiesTo(page, update)).toEqual({ b: 0, c: 0 });
    });

    it('a volatile unreceipted send reaches the placed neighbour and misses a session that has just joined', async () => {
        const { page, named } = openPageBetweenLayouts(JOINER_CASE);
        const update = createUpdate('before-the-join-is-placed');

        const result = await page.enqueue(update);
        page.acceptOverlay(named.overlay);
        await vi.advanceTimersByTimeAsync(500);

        expect(result.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 0 });
    });

    it.each(['none', 'receiver'] as const)(
        'a durable send (ack %s) waits, and goes out once over the layout that arrives, to a session that has just joined too',
        async (ack) => {
            const { page, named } = openPageBetweenLayouts(JOINER_CASE);
            const update = createUpdate('durable', { durability: 'local-outbox', ack });

            const result = await page.enqueue(update);
            await vi.advanceTimersByTimeAsync(500);
            const settledInGap = readAttemptOutcomes(page);
            page.acceptOverlay(named.overlay);
            await vi.advanceTimersByTimeAsync(500);

            expect(result.verdict).toEqual({ kind: 'admitted', durable: true, queuedAttempts: 0 });
            expect(settledInGap).toEqual(new Set(['not-ready']));
            expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
        }
    );

    it('a durable send that waited for the layout reaches a session whose channel opens after the layout arrived', async () => {
        const { page, named } = openPageBetweenLayouts({ ...JOINER_CASE, openPeerIds: ['b'], openingPeerIds: ['c'] });
        const update = createUpdate('durable-late-neighbour', { durability: 'local-outbox' });

        await page.enqueue(update);
        await vi.advanceTimersByTimeAsync(500);
        page.acceptOverlay(named.overlay);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 0 });
        await page.openEdge('c');
        await vi.advanceTimersByTimeAsync(500);

        expect(await readCopiesTo(page, update)).toEqual({ b: 1, c: 1 });
    });

    it('a durable send whose copies were prepared before the snapshot waits for the layout that arrives', async () => {
        const { page, named, nameLayout } = openPage(JOINER_CASE);
        const update = createUpdate('durable-prepared', { durability: 'local-outbox' });

        const result = await page.enqueue(update);
        nameLayout();
        await vi.advanceTimersByTimeAsync(500);
        const settledInGap = readAttemptOutcomes(page);
        page.acceptOverlay(named.overlay);
        await vi.advanceTimersByTimeAsync(500);

        expect(result.verdict).toEqual({ kind: 'admitted', durable: true, queuedAttempts: 1 });
        expect(settledInGap).toEqual(new Set(['not-ready']));
        expect((await readCopiesTo(page, update)).b).toBe(1);
    });
});

describe('a granted publication over rtc while the layout the room names has not arrived', () => {
    useFakeClock();

    it.each(
        [
            { durability: 'volatile', copies: { b: 1, c: 1 } },
            { durability: 'local-outbox', copies: { b: 0, c: 0 } }
        ] as const
    )('prepared before the snapshot, follows the $durability its session gives it by default', async ({ durability, copies }) => {
        const crypto = await createAvailablePublicationCryptoFixture();
        const { page, nameLayout } = openPage({
            snapshot: createPublicationRoomSnapshot({
                sessionIds: SESSION_IDS,
                snapshotVersion: 4,
                keys: { a: toGroupPresencePublicationKey(crypto)! },
                grants: { a: PUBLISH_ONLY, b: SUBSCRIBE_ONLY, c: SUBSCRIBE_ONLY, d: SUBSCRIBE_ONLY }
            }),
            pageInput: {
                grantedTopics: createRtcGrantedTopicsFixture([PUBLICATION_TOPIC_ID]),
                publicationCrypto: crypto,
                qosProvider: { defaultsForMessage: () => ({ durability: { algo: durability, opts: {} } }) }
            }
        });
        const publication = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: PUBLICATION_TOPIC_ID, resourceId: 'feed', contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'room.granted-feed.v1',
            resource: { text: 'feed' },
            options: { reliability: 'best-effort', ack: 'none', ttlMs: 30_000 }
        });

        const result = await page.enqueue(publication);
        nameLayout();

        expect(result.verdict).toMatchObject({ kind: 'admitted', queuedAttempts: 2 });
        expect(await readCopiesTo(page, publication)).toEqual(copies);
    });
});

describe('another session\'s copy while the layout the room names has not arrived', () => {
    useFakeClock();

    it('is delivered and passed on over the held layout', async () => {
        const snapshot = createOriginSnapshot(SESSION_IDS, 4);
        const copy = createUpdate('relayed');
        const { page: author } = openPageBetweenLayouts({ held: CHAIN_PREVIOUS, openPeerIds: ['b'] });
        await author.enqueue(copy);
        const [received] = (await author.readSent('b')).filter((sent) => sent.id.msgId === copy.id.msgId);
        const relay = createRtcRelayOverlayFixture({
            selfPeerId: 'b',
            snapshot,
            neighbourPeerIds: ['a', 'c'],
            initialOverlay: createOriginOverlay(CHAIN_PREVIOUS.b ?? [], CHAIN_PREVIOUS),
            overlayIds: [OVERLAY_ID]
        });
        relay.acceptSnapshotBeforeLayout(toAcceptedLayout(snapshot, toPromotedLayout(NAMED), 'b').snapshot);
        await relay.receive(received!, 'a');

        expect(readCopies(relay.delivered, copy)).toBe(1);
        expect(readCopies(await relay.readSent('c'), copy)).toBe(1);
    });
});
