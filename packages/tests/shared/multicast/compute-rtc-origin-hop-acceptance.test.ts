import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';

import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginFrozenTargets,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

const NEXT_HOP_PEER_IDS = ['b', 'c', 'd'];

describe('the hop acceptance an RTC origin room send states at admission', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['hand-over', 'hold'] as const)(
        'accepts the owned children whose lane is open and refuses the rest (%s leg)',
        async (carrierGap: RtcCarrierGapAdmission) => {
            const fixture = createHopFixture(['b', 'c']);

            const admitted = await fixture.manager.enqueueLegIfAbsent(createLiveFrame('subset'), carrierGap);

            expect(admitted.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 2 });
            expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: ['b', 'c'], refusedPeerIds: ['d'] });
        }
    );

    it('accepts every owned child when every lane is open', async () => {
        const fixture = createHopFixture(NEXT_HOP_PEER_IDS);

        const admitted = await fixture.manager.enqueueLegIfAbsent(createLiveFrame('all'), 'hand-over');

        expect(admitted.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 3 });
        expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: ['b', 'c', 'd'], refusedPeerIds: [] });
    });

    it('refuses every owned child on the no-route a leg with a fallback carrier answers when no lane is open', async () => {
        const fixture = createHopFixture([]);

        const handedOver = await fixture.manager.enqueueLegIfAbsent(createLiveFrame('none'), 'hand-over');

        expect(handedOver.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(handedOver.hopAcceptance).toEqual({ acceptedPeerIds: [], refusedPeerIds: ['b', 'c', 'd'] });
    });

    // With no lane open the fan-out plans every owned child, so the refusal comes from lane readiness, not its drop.
    it('refuses every owned child on a leg without a fallback carrier when no lane is open', async () => {
        const fixture = createHopFixture([]);

        const held = await fixture.manager.enqueueLegIfAbsent(createLiveFrame('held'), 'hold');

        expect(held.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(held.hopAcceptance).toEqual({ acceptedPeerIds: [], refusedPeerIds: ['b', 'c', 'd'] });
    });

    it('names a ready owned child a fan-out limit does not address in neither list', async () => {
        const fixture = createHopFixture(NEXT_HOP_PEER_IDS);

        const admitted = await fixture.manager.enqueueLegIfAbsent(createLiveFrame('limited', 1), 'hand-over');

        expect(admitted.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: ['b'], refusedPeerIds: [] });
    });

    it('refuses the closed child that alone leads to one recipient, beside the open child to another', async () => {
        const fixture = createLayoutFixture({
            nextHopsBySessionId: { a: ['b', 'c'], b: ['a', 'x'], c: ['a', 'y'], x: ['b'], y: ['c', 'z'], z: ['y'] },
            readyPeerIds: ['c']
        });
        const message: ALMessage = { ...createLiveFrame('tree'), targets: toOriginFrozenTargets(['x', 'y'], 4) };

        const admitted = await fixture.manager.enqueueLegIfAbsent(message, 'hand-over');

        expect(admitted.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: ['c'], refusedPeerIds: ['b'] });
    });

    it('is admitted over the open child when the first way to the one recipient is closed', async () => {
        const fixture = createLayoutFixture({
            nextHopsBySessionId: { a: ['b', 'c'], b: ['a', 'x'], c: ['a', 'x'], x: ['b', 'c'] },
            readyPeerIds: ['c']
        });
        const message: ALMessage = { ...createLiveFrame('mesh'), targets: toOriginFrozenTargets(['x'], 4) };

        const admitted = await fixture.manager.enqueueLegIfAbsent(message, 'hand-over');

        expect(admitted.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: ['c'], refusedPeerIds: [] });
    });

    it.each(['dequeue', 'replan'] as const)('states none on a %s plan, which no admission returns', (stage) => {
        const fixture = createHopFixture(['b', 'c']);

        expect(fixture.manager['planOutgoingMessage'](createLiveFrame(stage), stage).hopAcceptance).toBeUndefined();
        expect(fixture.manager['planOutgoingMessage'](createLiveFrame(stage), 'admission').hopAcceptance).toEqual({
            acceptedPeerIds: ['b', 'c'],
            refusedPeerIds: ['d']
        });
    });

    it('states none for a send refused before its fan-out', async () => {
        const fixture = createHopFixture(NEXT_HOP_PEER_IDS);
        const worldFrame: ALMessage = { ...createLiveFrame('world'), targets: { mode: 'broadcast', scope: 'world' } };

        const refused = await fixture.manager.enqueueLegIfAbsent(worldFrame, 'hand-over');

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
        expect(refused.hopAcceptance).toBeUndefined();
    });
});

function createHopFixture(readyPeerIds: readonly string[]): RtcOriginOverlayFixture {
    const fixture = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', ...NEXT_HOP_PEER_IDS], 4),
        nextHopPeerIds: NEXT_HOP_PEER_IDS
    });
    fixture.ready.peerIds = readyPeerIds;
    return fixture;
}

interface LayoutFixtureInput {
    /** The accepted layout's whole adjacency, the origin `a` first. */
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>>;
    readonly readyPeerIds: readonly string[];
}

function createLayoutFixture({ nextHopsBySessionId, readyPeerIds }: LayoutFixtureInput): RtcOriginOverlayFixture {
    const fixture = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(Object.keys(nextHopsBySessionId), 4),
        nextHopPeerIds: nextHopsBySessionId.a!,
        nextHopsBySessionId
    });
    fixture.ready.peerIds = readyPeerIds;
    return fixture;
}

/** A best-effort latest-wins frame from the origin `a`, as a live channel sends it, with an optional fan-out limit. */
function createLiveFrame(resourceId: string, fanoutLimit?: number): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { resourceId },
            options: { reliability: 'best-effort', ack: 'none', ttlMs: 1_000, fanoutLimit }
        }
    );
}
