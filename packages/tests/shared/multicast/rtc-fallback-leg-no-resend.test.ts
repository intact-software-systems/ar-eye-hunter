import {
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALOutboundMemory } from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { advanceSettlingWebCrypto } from '../advance-until.ts';
import { createTestDurableWorkOwnership } from '../alm/session-outbound-test-runtime.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    readCopies,
    signRoomNackPayload,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

const leg = vi.hoisted(() => ({ maxResends: undefined as number | undefined }));

vi.mock('@shared/alm/outbound/fallback-carrier/fallback-leg-max-receipt-resends.ts', () => ({
    get FALLBACK_LEG_MAX_RECEIPT_RESENDS() {
        return leg.maxResends;
    }
}));

/** Past the end of every receipt, inside the message's 30 s lifetime. */
const SETTLE_MS = 12_000;
/** What a timer and the work it starts may take on top of the receipt windows. */
const WORK_MS = 500;

describe('the RTC leg of a send whose receipt stays open for one player', () => {
    useFakeClock();
    beforeEach(() => {
        leg.maxResends = undefined;
    });

    it.each<{ maxResends: number | undefined; carrierGap: RtcCarrierGapAdmission; copies: number; endsAfterMs: number; }>([
        { maxResends: undefined, carrierGap: 'hand-over', copies: 4, endsAfterMs: 8_000 },
        { maxResends: 0, carrierGap: 'hand-over', copies: 1, endsAfterMs: 2_000 },
        { maxResends: 0, carrierGap: 'hold', copies: 4, endsAfterMs: 8_000 }
    ])(
        'with $maxResends resends for a leg with a fallback, one admitted to $carrierGap ends after $copies copies and $endsAfterMs ms',
        async ({ maxResends, carrierGap, copies, endsAfterMs }) => {
            leg.maxResends = maxResends;
            const origin = createOrigin();
            const message = createRoomSend('volatile');
            const sentAtMs = Date.now();

            await origin.manager.enqueueLegIfAbsent(message, carrierGap);
            await advanceSettlingWebCrypto(100);
            await confirm(origin, message, 'b');
            await advanceSettlingWebCrypto(SETTLE_MS);

            expect(readCopies(origin.channels.c!.sent, message)).toBe(copies);
            expect(readCopies(origin.channels.b!.sent, message)).toBe(1);
            const ends = readLegEnds(origin, sentAtMs);
            expect(ends).toEqual([{ afterMs: expect.any(Number), confirmed: ['b'], unconfirmed: ['c'] }]);
            expect(ends[0]!.afterMs).toBeGreaterThanOrEqual(endsAfterMs);
            expect(ends[0]!.afterMs).toBeLessThan(endsAfterMs + WORK_MS);
        }
    );

    it('gets no resends back from the copy a player asks for that was not in sync yet', async () => {
        leg.maxResends = 0;
        const origin = createOrigin();
        const message = createRoomSend('volatile');
        await origin.manager.enqueueLegIfAbsent(message, 'hand-over');
        await advanceSettlingWebCrypto(100);
        await confirm(origin, message, 'b');

        const askedAgainAtMs = Date.now();
        await reportNotInSync(origin, message, 'c');
        await advanceSettlingWebCrypto(SETTLE_MS);

        expect(readCopies(origin.channels.c!.sent, message)).toBe(2);
        const ends = readLegEnds(origin, askedAgainAtMs);
        expect(ends).toEqual([{ afterMs: expect.any(Number), confirmed: ['b'], unconfirmed: ['c'] }]);
        expect(ends[0]!.afterMs).toBeLessThan(2_000 + WORK_MS);
    });

    it.each([
        { reloaded: 'inside the window', goneForMs: 500, endsAfterMs: 2_000 },
        { reloaded: 'after the window', goneForMs: 5_000, endsAfterMs: 5_100 }
    ])('goes on after a reload $reloaded: a stored send is named for the hand-over and ends with no copy more', async ({ goneForMs, endsAfterMs }) => {
        leg.maxResends = 0;
        const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
        const before = createOrigin(backend);
        await before.manager.watchResumedFallbacks(() => {});
        const message = createRoomSend('local-outbox');
        const sentAtMs = Date.now();
        await before.manager.enqueueLegIfAbsent(message, 'hand-over');
        await advanceSettlingWebCrypto(100);
        await confirm(before, message, 'b');
        await before.manager.dispose();
        vi.setSystemTime(Date.now() + goneForMs);

        const after = createOrigin(backend);
        const resumed: string[] = [];
        await after.manager.watchResumedFallbacks((messages) => resumed.push(...messages.map(({ id }) => id.msgId)));
        await advanceSettlingWebCrypto(SETTLE_MS);

        expect(resumed).toEqual([message.id.msgId]);
        expect(readCopies(after.channels.c!.sent, message)).toBe(0);
        const ends = readLegEnds(after, sentAtMs);
        expect(ends).toEqual([{ afterMs: expect.any(Number), confirmed: ['b'], unconfirmed: ['c'] }]);
        expect(ends[0]!.afterMs).toBeGreaterThanOrEqual(endsAfterMs);
        expect(ends[0]!.afterMs).toBeLessThan(endsAfterMs + WORK_MS);
    });
});

function createOrigin(backend?: ReturnType<typeof createVolatileALOutboundMemory>['backend']): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        nextHopPeerIds: ['b', 'c'],
        stores: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs: Date.now,
            canonicalScope: 'browser-session:a',
            decodePrepared: decodeALOutboundTransportMessage,
            outboundBackend: backend
        }),
        durableWorkOwnership: createTestDurableWorkOwnership(true),
        // As a browser page does, so an ended receipt never settles before the page watches for it.
        holdsResumedFallbacks: backend !== undefined
    });
}

interface LegEnd {
    readonly afterMs: number;
    readonly confirmed: readonly string[];
    readonly unconfirmed: readonly string[];
}

function readLegEnds(origin: RtcOriginOverlayFixture, fromMs: number): readonly LegEnd[] {
    return origin.settlements.flatMap((settled) =>
        settled.kind === 'receipt-exhausted'
            ? [{ afterMs: settled.atMs - fromMs, confirmed: settled.confirmedPeerIds, unconfirmed: settled.unconfirmedPeerIds }]
            : []
    );
}

async function confirm(origin: RtcOriginOverlayFixture, message: ALMessage, peerId: string): Promise<void> {
    await acknowledgeAtOrigin(origin.manager, {
        msgId: message.id.msgId,
        fromPeerId: peerId,
        logicalRecipientPeerId: peerId,
        status: 'delivered',
        key: ROOM_PUBLICATION_CRYPTO
    });
}

async function reportNotInSync(origin: RtcOriginOverlayFixture, message: ALMessage, peerId: string): Promise<void> {
    const ts = Date.now();
    const payload = await signRoomNackPayload(toTestALNackPayload({
        msgId: message.id.msgId,
        fromPeerId: peerId,
        toPeerId: 'a',
        originPeerId: 'a',
        reason: 'not-yet-in-sync',
        observedAtEpochMs: ts
    }));
    await origin.manager.acceptControlMessage(
        newALNackControlMessage({ v: 4, msgId: 'not-in-sync', senderId: peerId, ts, traceId: 'not-in-sync' }, payload)
    );
}

function createRoomSend(durability: 'volatile' | 'local-outbox'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: durability, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { text: durability },
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            qos: { durability: { algo: durability } }
        }
    });
}
