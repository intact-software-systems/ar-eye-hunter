import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import type {
    RallarStorageUnavailablePolicy,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage
} from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { signALPublicationProof, verifyALPublicationProof } from '@shared/al-contracts/publication-proof/al-publication-proof.ts';
import { computeRtcFrozenAudienceRefusal } from '@shared/multicast/web-rtc-overlay-frozen-audience.ts';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';
import { createDefaultOutboundTestRuntime, createVolatileOutboundTestStores } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../shared/alm/outbound-test-payload.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';

import { BrowserMessageFallbackController } from '@shared-web/browser/messages/browser-message-fallback-controller.ts';
import { BrowserMessageInputValidator } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserTypedMessageChannels } from '@shared-web/browser/messages/browser-typed-message-channels.ts';
import { EdgeOrderSendStreams } from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { AL_DELIVERY_ADMITTED_STATES, type ALDeliveryAdmissionVerdict, type ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundDispatchPlan, ALOutboundEnqueueResult, ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { toNotReady } from './browser-message-resumed-hand-over-fixture.ts';

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

afterEach(() => vi.useRealTimers());

describe('typed message fallback identity', () => {
    it.each([-20_000, 20_000])('keeps the signed deadline through WS handover with device offset %i', async (offsetMs) => {
        const createdAtEpochMs = 100_000;
        let serverNowMs = createdAtEpochMs;
        vi.setSystemTime(createdAtEpochMs + offsetMs);
        const { subtle, keyPair } = ROOM_PUBLICATION_CRYPTO;
        const fixture = createChannel({
            serverNowMs: () => serverNowMs,
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({ msg, lane: 'volatile', preparedMessages: [], dropReasonCode: undefined, recordsSentPositions: ['b'] }),
            firstSigner: async (message) =>
                (await signALPublicationProof({ subtle, keyPair, message }))
                    .mapBoth((failure) => failure.message, (signed) => signed)
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ttlMs: 1000, ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        serverNowMs = 100_999;
        fixture.settlements.rtc({
            kind: 'receipt-exhausted',
            msgId: handle.msgId,
            carrier: 'rtc',
            atMs: serverNowMs,
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['b'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'Receipt budget elapsed.',
            traceId: handle.traceId
        });
        await vi.waitFor(() => expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']));
        const copy = fixture.attempts[1]!.message;
        expect(copy.id.ts).toBe(createdAtEpochMs);
        expect(copy.audit?.createdTs).toBe(createdAtEpochMs);
        expect(copy.constraints?.expiresAtMs).toBe(101_000);
        const publicKey = await subtle.importKey('jwk', keyPair.publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        expect((await verifyALPublicationProof({ subtle, publicKey, message: copy })).right).toBe(copy);
        serverNowMs = 101_000;
        expect(handle.lifecycle().state).toBe('expired');
    });

    it('hands WS the granted frame its RTC admission froze, marked and signed, which the WS server ingress decodes (Q5)', async () => {
        const { subtle, keyPair } = ROOM_PUBLICATION_CRYPTO;
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg: toGrantedFrozenMessage(msg),
                lane: 'volatile',
                preparedMessages: [],
                dropReasonCode: undefined,
                recordsSentPositions: ['b']
            }),
            firstSigner: async (message) =>
                (await signALPublicationProof({ subtle, keyPair, message })).mapBoth((failure) => failure.message, (signed) => signed)
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        fixture.settlements.rtc({
            kind: 'receipt-exhausted',
            msgId: handle.msgId,
            carrier: 'rtc',
            atMs: Date.now(),
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['b'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'Receipt budget elapsed.',
            traceId: handle.traceId
        });
        await vi.waitFor(() => expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']));

        const copy = fixture.attempts[1]!.message;
        expect(copy.targets).toMatchObject({ mode: 'multicast', recipientPeerIds: ['b'], snapshotVersion: 4, granted: true });
        const publicKey = await subtle.importKey('jwk', keyPair.publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        expect((await verifyALPublicationProof({ subtle, publicKey, message: copy })).right).toBe(copy);
        expect(decodeALMessageValue(JSON.parse(JSON.stringify(copy))).left).toBeUndefined();
    });

    // The page saves a stored message on each carrier apart, so one that dies between the two saves hands it over again whole:
    // the copy its WS store then holds must be the same.
    it.each(
        [
            { durability: 'volatile', mode: 'receiver', named: ['c'] },
            { durability: 'local-checkpoint', mode: 'receiver', named: ['b', 'c'] },
            { durability: 'local-outbox', mode: 'receiver', named: ['b', 'c'] },
            { durability: 'local-inbox', mode: 'receiver', named: ['b', 'c'] },
            // Under a hop receipt b confirmed as a next hop, and says nothing of whom it relays for.
            { durability: 'volatile', mode: 'hop', named: ['b', 'c'] }
        ] as const
    )('hands WS a $durability send that b confirmed by a $mode receipt for $named', async ({ durability, mode, named }) => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg: toALFrozenMulticastMessage(msg, { recipientPeerIds: ['b', 'c'], snapshotVersion: 4 }),
                lane: 'volatile',
                preparedMessages: [],
                dropReasonCode: undefined
            }),
            durability
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        const receipt = { msgId: handle.msgId, traceId: handle.traceId, carrier: 'rtc' as const, atMs: Date.now(), mode };
        fixture.settlements.rtc({
            ...receipt,
            kind: 'acknowledgement',
            confirmedHopPeerIds: ['b'],
            unconfirmedHopPeerIds: ['c'],
            expectedRecipientPeerIds: ['b', 'c'],
            confirmedRecipientPeerIds: ['b'],
            unconfirmedRecipientPeerIds: ['c'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: false
        });
        fixture.settlements.rtc({
            ...receipt,
            kind: 'receipt-exhausted',
            confirmedPeerIds: ['b'],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['c'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'Receipt budget elapsed.'
        });
        await vi.waitFor(() => expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']));

        expect(fixture.attempts[1]!.message.targets).toMatchObject({ recipientPeerIds: named });
    });

    // The rule asks who has confirmed, and not why the RTC leg ended.
    it('hands WS a send whose attempts were not ready three times for the recipient that has not confirmed', async () => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg: toALFrozenMulticastMessage(msg, { recipientPeerIds: ['b', 'c'], snapshotVersion: 4 }),
                lane: 'volatile',
                preparedMessages: [],
                dropReasonCode: undefined
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        fixture.settlements.rtc(toReceiptOfB(handle));
        for (const attemptId of ['1', '2', '3']) {
            fixture.settlements.rtc({ ...toNotReady(handle.msgId, attemptId), traceId: handle.traceId });
        }
        await vi.waitFor(() => expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']));

        expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'not-ready' });
        expect(fixture.attempts[1]!.message.targets).toMatchObject({ recipientPeerIds: ['c'] });
    });

    // A page loaded again keeps its session and loses what it had in memory, so what the page before it confirmed says nothing.
    it.each([
        { page: 'is the one of the send', atSend: ['b@1', 'c@1'], atHandOver: ['b@1', 'c@1'], named: ['c'] },
        { page: 'came back under a new stay', atSend: ['b@1', 'c@1'], atHandOver: ['b@2', 'c@1'], named: ['b', 'c'] },
        { page: 'left and is not back', atSend: ['b@1', 'c@1'], atHandOver: ['c@1'], named: ['c'] },
        { page: 'was not known to the sender at the send', atSend: ['c@1'], atHandOver: ['b@1', 'c@1'], named: ['b', 'c'] },
        { page: 'is in a room the page holds no more', atSend: ['b@1', 'c@1'], atHandOver: [], named: ['c'] }
    ])('hands WS a send that b confirmed for $named when the page of b $page', async ({ atSend, atHandOver, named }) => {
        let stays: readonly string[] = atSend;
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg: toALFrozenMulticastMessage(msg, { recipientPeerIds: ['b', 'c'], snapshotVersion: 4 }),
                lane: 'volatile',
                preparedMessages: [],
                dropReasonCode: undefined
            }),
            readRoomSessions: () => stays.map(toPresenceSession)
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        fixture.settlements.rtc(toReceiptOfB(handle));
        stays = atHandOver;
        for (const attemptId of ['1', '2', '3']) {
            fixture.settlements.rtc({ ...toNotReady(handle.msgId, attemptId), traceId: handle.traceId });
        }
        await vi.waitFor(() => expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']));

        expect(fixture.attempts[1]!.message.targets).toMatchObject({ recipientPeerIds: named });
    });

    it.each(['rtc-with-ws-fallback', 'ws-then-rtc'] as const)(
        'preserves the complete envelope across %s after the current room changes',
        async (strategy) => {
            const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT, firstDurationMs: 50 });
            const result = await fixture.channel.send({ action: 'ready' }, {
                strategy,
                seq: 7,
                orderingKey: 'ready-order',
                minSnapshotVersion: 9,
                ttlHops: 8
            });

            await result.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(
                strategy === 'ws-then-rtc' ? ['ws', 'rtc'] : ['rtc', 'ws']
            );
            const original = fixture.attempts[0].message;
            expect(fixture.attempts[1].message).toEqual(original);
            expect(result.msgId).toBe(original.id.msgId);
            expect(original.targets).toMatchObject({
                groupRef: fixture.originalRoom,
                minSnapshotVersion: 9,
                rosterVersion: CACHED_ROSTER_VERSION
            });
            expect(original.ordering).toMatchObject({ seq: 7, orderingKey: 'ready-order' });
            expect(original.route.contextId).toBe('room-one');
            expect(original.constraints?.expiresAtMs).toBe(Date.parse('2026-01-01T00:00:30Z'));
            expect(result.lifecycle().state).toBe('queued');
            expect(result.lifecycle().evidence.attempts).toMatchObject([{ carrier: strategy === 'ws-then-rtc' ? 'ws' : 'rtc', outcome: 'unroutable' }]);
        }
    );

    it('counts a second attempt only when the fallback carrier really starts it', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        expect(handle.lifecycle().evidence.attempts).toHaveLength(1);
        fixture.settlements.ws({
            kind: 'attempt-started',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            attemptId: 'ws-attempt',
            traceId: 'trace-browser-message-fallback-identity'
        });
        expect(handle.lifecycle().evidence.attempts).toMatchObject([
            { carrier: 'rtc', outcome: 'unroutable' },
            { carrier: 'ws', attemptId: 'ws-attempt' }
        ]);
        expect(handle.lifecycle().state).toBe('queued');
    });

    it.each(
        [
            ['rtc-with-ws-fallback', ['rtc', 'ws'], 'queued'],
            ['rtc', ['rtc'], 'rejected']
        ] as const
    )('moves an ack the first carrier refuses as unsupported to the fallback carrier on %s', async (strategy, carriers, state) => {
        const detail = 'ack receiver is unsupported for rtc multicast targets';
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: detail,
                dropReasonCode: 'unsupported'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { strategy, ack: 'receiver' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe(state);
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(carriers);
        // The fallback carries the same envelope, algorithm included: only the carrier changes.
        expect(fixture.attempts.map((attempt) => attempt.message)).toEqual(carriers.map(() => fixture.attempts[0].message));
        expect(fixture.attempts[0].message.delivery?.ack).toBe('receiver');
    });

    it.each(
        [
            ['rtc-with-ws-fallback', 'none', ['rtc', 'ws'], 'queued'],
            ['rtc-with-ws-fallback', 'receiver', ['rtc', 'ws'], 'queued'],
            ['rtc', 'none', ['rtc'], 'rejected'],
            ['rtc', 'receiver', ['rtc'], 'rejected']
        ] as const
    )('moves a %s send with ack %s whose RTC room exceeds the wire audience bound (R-S2c-ii-13)', async (strategy, ack, carriers, state) => {
        const audience = { recipientPeerIds: Array.from({ length: 299 }, (_, index) => `s${index}`), snapshotVersion: 4 };
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) =>
                computeRtcFrozenAudienceRefusal(toALFrozenMulticastMessage(msg, audience), msg).fold(
                    (refusal) => ({ ...refusal, preparedMessages: [] }),
                    () => {
                        throw new Error('A room of 300 sessions must exceed the RTC room limit');
                    }
                )
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { strategy, ack });

        const { lifecycle } = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const detail = 'RTC room multicast audience of 299 recipients exceeds the RTC room limit of 256';
        expect(lifecycle.state).toBe(state);
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(carriers);
        // Alone, the refusal is the verdict; with a fallback it is the evidence row of the refused RTC leg.
        expect(lifecycle.evidence).toMatchObject(
            state === 'rejected'
                ? { reason: detail }
                : { attempts: [{ carrier: 'rtc', outcome: 'refused', refusalReason: 'unsupported', detail }] }
        );
    });

    it.each(
        [
            ['rtc-with-ws-fallback', ['rtc', 'ws'], 'queued'],
            ['rtc', ['rtc'], 'rejected']
        ] as const
    )('settles a frame its RTC admission cannot sign on %s, handing over only the request it was given', async (strategy, carriers, state) => {
        const detail = 'sign-failed: the page key refused to sign';
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({ msg, lane: 'volatile', preparedMessages: [], dropReasonCode: undefined, recordsSentPositions: ['b'] }),
            firstSigner: async () => Either.ofLeft(detail)
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { strategy, seq: 1, orderingKey: 'ready-order' });

        const { lifecycle } = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(lifecycle.state).toBe(state);
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(carriers);
        // The fallback carries the request: no record, sequence or proof of the RTC admission that committed nothing.
        expect(fixture.attempts.map((attempt) => attempt.message)).toEqual(carriers.map(() => fixture.attempts[0].message));
        expect(fixture.attempts[0].message.ordering).toEqual({ orderingKey: 'ready-order', seq: 1 });
        expect(fixture.attempts[0].message.proof).toBeUndefined();
        expect(lifecycle.evidence).toMatchObject(
            state === 'rejected'
                ? { reason: detail }
                : { attempts: [{ carrier: 'rtc', outcome: 'refused', refusalReason: 'unsupported', detail }] }
        );
    });

    it('records the refused rtc leg as an evidence row that the retried ws leg follows', async () => {
        const detail = 'ack receiver is unsupported for rtc multicast targets';
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: detail,
                dropReasonCode: 'unsupported'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { strategy: 'rtc-with-ws-fallback', ack: 'receiver' });

        const { lifecycle } = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(lifecycle.state).toBe('queued');
        expect(lifecycle.evidence.attempts).toEqual([expect.objectContaining({
            carrier: 'rtc',
            outcome: 'refused',
            refusalReason: 'unsupported',
            submissionAttempted: false,
            detail: expect.stringContaining('unsupported')
        })]);
        fixture.settlements.ws({
            kind: 'attempt-started',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            attemptId: 'ws-attempt',
            traceId: 'trace-browser-message-fallback-identity'
        });
        expect(handle.lifecycle().evidence.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc', 'ws']);
    });

    it('expires a send whose unsupported first carrier hands over after the deadline', async () => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstDurationMs: 101,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: 'unsupported',
                dropReasonCode: 'unsupported'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ttlMs: 100, ack: 'receiver' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('expired');
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc']);
    });

    it('fails a direct RTC no-route send without starting fallback', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { strategy: 'rtc' });
        expect((await handle.wait()).lifecycle).toMatchObject({ state: 'failed', evidence: { reason: 'no route' } });
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc']);
    });

    it.each(
        [
            ['expired', 'expired', { kind: 'expired', detail: 'expired' }],
            ['superseded', 'superseded', { kind: 'superseded', detail: 'superseded' }],
            ['skipped', 'failed', { kind: 'skipped', reason: 'planner-drop', detail: 'skipped' }],
            ['failed', 'failed', { kind: 'failed', detail: 'failed' }],
            ['unauthorized', 'rejected', { kind: 'refused', reason: 'unauthorized', detail: 'unauthorized' }],
            ['malformed', 'rejected', { kind: 'refused', reason: 'malformed', detail: 'malformed' }],
            ['capacity', 'rejected', { kind: 'refused', reason: 'capacity', detail: 'capacity' }],
            ['accepted', 'queued', { kind: 'admitted', durable: false, queuedAttempts: 1 }],
            ['enqueued', 'queued', { kind: 'admitted', durable: true, queuedAttempts: 1 }],
            ['duplicate', 'accepted', { kind: 'duplicate' }]
        ] satisfies ReadonlyArray<readonly [string, string, ALDeliveryAdmissionVerdict]>
    )(
        'does not try another carrier after %s',
        async (_label, state, verdict) => {
            const fixture = createChannel({ firstVerdict: verdict });
            const result = await fixture.channel.send({ action: 'ready' });
            expect((await result.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe(state);
            expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc']);
        }
    );

    it('ends a send its first carrier refuses for capacity rejected with the typed failure, and starts no WS leg (D78)', async () => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: 'The session is over its volatile bound.',
                dropReasonCode: 'capacity'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: {
                failure: { kind: 'refused', reason: 'capacity' },
                reason: 'The session is over its volatile bound.'
            }
        });
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc']);
    });

    it.each(
        [
            ['rtc-with-ws-fallback', ['rtc', 'ws'], 'queued'],
            ['rtc', ['rtc'], 'failed']
        ] as const
    )(
        'hands a rate-limited RTC admission to WS at once on %s (D56, Q5)',
        async (strategy, carriers, state) => {
            const fixture = createChannel({
                firstVerdict: { kind: 'unroutable', reason: 'rate-limited', detail: 'rate-limited' }
            });
            const handle = await fixture.channel.send({ action: 'ready' }, { strategy });

            expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe(
                state
            );
            expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(carriers);
            expect(handle.lifecycle().evidence.attempts[0]).toMatchObject({
                carrier: 'rtc',
                outcome: 'unroutable',
                unroutableReason: 'rate-limited'
            });
        }
    );

    it.each(['payload', 'identity', 'authority', 'unchanged'] as const)('keeps %s planner output behind ALM validation before fallback', async (change) => {
        const fixture = createChannel({
            firstVerdict: NO_ROUTE_VERDICT,
            firstDurationMs: 0,
            selectedLifetimeMs: undefined,
            firstPlanner: (msg) => ({
                msg: change === 'payload'
                    ? { ...msg, payload: { ...msg.payload, resource: '{"changed":true}' } }
                    : change === 'identity'
                    ? { ...msg, id: { ...msg.id, msgId: 'changed' } }
                    : change === 'authority'
                    ? { ...msg, targets: { mode: 'unicast', toPeerId: 'changed' } }
                    : msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: 'No route',
                dropReasonCode: 'no-route'
            })
        });
        const result = await fixture.channel.send({ action: 'ready' });
        expect((await result.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe(change === 'unchanged' ? 'queued' : 'failed');
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(change === 'unchanged' ? ['rtc', 'ws'] : ['rtc']);
        expect(result.msgId).toBe(fixture.attempts[0].message.id.msgId);
    });

    it('stops fallback at the original caller deadline', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT, firstDurationMs: 101 });
        const result = await fixture.channel.send({ action: 'ready' }, { ttlMs: 100 });
        expect((await result.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('expired');
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(['rtc']);
        await result.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        expect(result.lifecycle().expiresAtMs).toBe(Date.parse('2026-01-01T00:00:00Z') + 100);
    });

    it.each([50, 100])('preserves a topic-selected 100ms bound when first admission takes %sms', async (duration) => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT, firstDurationMs: duration, selectedLifetimeMs: 100 });
        const result = await fixture.channel.send({ action: 'ready' }, { ttlMs: 60_000 });
        await result.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        expect(result.lifecycle().expiresAtMs).toBe(Date.parse('2026-01-01T00:00:00Z') + 100);
        expect(fixture.attempts.map((attempt) => attempt.carrier)).toEqual(duration === 100 ? ['rtc'] : ['rtc', 'ws']);
        if (duration === 50) {
            expect(fixture.attempts[1].message.constraints?.expiresAtMs).toBe(result.lifecycle().expiresAtMs);
        }
        expect(fixture.attempts[0].message.constraints?.expiresAtMs).toBe(Date.parse('2026-01-01T00:00:00Z') + 60_000);
    });

    it('does not submit a message whose explicit deadline has already elapsed', async () => {
        const fixture = createChannel({ firstVerdict: ADMITTED_VERDICT });
        const result = await fixture.channel.send({ action: 'ready' }, { ttlMs: 0 });
        expect((await result.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('expired');
        expect(fixture.attempts).toEqual([]);
    });

    it('applies canonical envelope collection limits before either carrier owns work', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, {
            nextHopPeerIds: Array.from({ length: 257 }, (_, index) => `peer-${index}`)
        });
        expect((await handle.wait()).lifecycle).toMatchObject({ state: 'rejected', evidence: { reason: expect.stringContaining('collection') } });
        expect(fixture.attempts).toEqual([]);
    });

    it('keeps a re-ask\'s corrId across the admission retry on the fallback carrier', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { corrId: 'corr-0' });

        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(fixture.attempts.map((attempt) => [attempt.carrier, attempt.message.actions])).toEqual([
            ['rtc', { corrId: 'corr-0' }],
            ['ws', { corrId: 'corr-0' }]
        ]);
        expect(handle.corrId).toBe('corr-0');
    });

    it('keeps a re-ask\'s corrId across the post-admission hand-over to WS', async () => {
        const fixture = createChannel({ firstVerdict: ADMITTED_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { corrId: 'corr-0', ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        fixture.settlements.rtc({
            kind: 'receipt-exhausted',
            msgId: handle.msgId,
            carrier: 'rtc',
            atMs: Date.now(),
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['peer-1'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'No receipt arrived.',
            traceId: 'trace-browser-message-fallback-identity'
        });

        await vi.waitFor(() => expect(fixture.attempts).toHaveLength(2));
        expect(fixture.attempts.map((attempt) => [attempt.carrier, attempt.message.actions])).toEqual([
            ['rtc', { corrId: 'corr-0' }],
            ['ws', { corrId: 'corr-0' }]
        ]);
    });

    it('keeps the send\'s trace when its RTC leg is refused as unsupported and WS takes the message', async () => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: 'ack receiver is unsupported for rtc multicast targets',
                dropReasonCode: 'unsupported'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver', traceId: 'trace-fallback' });

        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(fixture.attempts.map((attempt) => [attempt.carrier, attempt.message.id.traceId])).toEqual([
            ['rtc', 'trace-fallback'],
            ['ws', 'trace-fallback']
        ]);
        expect(handle.traceId).toBe('trace-fallback');
    });

    it('keeps the minted trace of a send that names none when its RTC leg is refused and WS takes the message', async () => {
        const fixture = createChannel({
            firstVerdict: ADMITTED_VERDICT,
            firstPlanner: (msg) => ({
                msg,
                lane: 'volatile',
                preparedMessages: [],
                dropReason: 'ack receiver is unsupported for rtc multicast targets',
                dropReasonCode: 'unsupported'
            })
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver' });

        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(fixture.attempts.map((attempt) => [attempt.carrier, attempt.message.id.traceId])).toEqual([
            ['rtc', handle.traceId],
            ['ws', handle.traceId]
        ]);
    });

    it('keeps the send\'s trace across the post-admission hand-over to WS', async () => {
        const fixture = createChannel({ firstVerdict: ADMITTED_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver', traceId: 'trace-hand-over' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        fixture.settlements.rtc({
            kind: 'receipt-exhausted',
            msgId: handle.msgId,
            carrier: 'rtc',
            atMs: Date.now(),
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['peer-1'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'No receipt arrived.',
            traceId: 'trace-hand-over'
        });

        await vi.waitFor(() => expect(fixture.attempts).toHaveLength(2));
        expect(fixture.attempts.map((attempt) => [attempt.carrier, attempt.message.id.traceId])).toEqual([
            ['rtc', 'trace-hand-over'],
            ['ws', 'trace-hand-over']
        ]);
    });

    it('states the send\'s trace on each carrier admission and on the fallback it starts', async () => {
        const recorded = vi.spyOn(BrowserMessageFallbackController.prototype, 'recordSettlement');
        onTestFinished(() => recorded.mockRestore());
        const fixture = createChannel({ firstVerdict: ADMITTED_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { ack: 'receiver', traceId: 'trace-hand-over' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        fixture.settlements.rtc({
            kind: 'receipt-exhausted',
            msgId: handle.msgId,
            carrier: 'rtc',
            atMs: Date.now(),
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['peer-1'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'No receipt arrived.',
            traceId: 'trace-hand-over'
        });

        const stated = () =>
            recorded.mock.results.flatMap((result) => result.type === 'return' ? result.value.settlements : [])
                .map((settlement) => [settlement.carrier, settlement.kind, settlement.traceId]);
        await vi.waitFor(() => expect(stated()).toContainEqual(['ws', 'admission', 'trace-hand-over']));
        expect(stated()).toEqual([
            ['rtc', 'admission', 'trace-hand-over'],
            ['rtc', 'carrier-fallback', 'trace-hand-over'],
            ['ws', 'admission', 'trace-hand-over']
        ]);
    });

    it('keeps a re-ask\'s corrId across the volatile downgrade', async () => {
        const fixture = createChannel({
            firstVerdict: { kind: 'storage-unavailable', cause: 'quota', detail: 'The storage quota is exhausted.' },
            durability: 'local-outbox',
            onStorageUnavailable: 'volatile'
        });
        const handle = await fixture.channel.send({ action: 'ready' }, { corrId: 'corr-0' });

        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(fixture.attempts.map((attempt) => attempt.message.qos?.durability)).toEqual([
            { algo: 'local-outbox' },
            { algo: 'volatile' }
        ]);
        expect(fixture.attempts.map((attempt) => attempt.message.actions)).toEqual([
            { corrId: 'corr-0' },
            { corrId: 'corr-0' }
        ]);
    });

    it('preserves excluded recipients and the sender fence on both carriers', async () => {
        const fixture = createChannel({ firstVerdict: NO_ROUTE_VERDICT });
        const handle = await fixture.channel.send({ action: 'ready' }, { exceptPeerIds: ['excluded-peer'], minSnapshotVersion: 9 });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        const roomBroadcast = expect.objectContaining({
            scope: 'room',
            exceptPeerIds: ['excluded-peer'],
            minSnapshotVersion: 9,
            rosterVersion: CACHED_ROSTER_VERSION
        });
        expect(fixture.attempts.map((attempt) => attempt.message.targets)).toEqual([roomBroadcast, roomBroadcast]);
    });
});

interface ChannelInput {
    readonly serverNowMs?: () => number;
    readonly firstVerdict: ALDeliveryAdmissionVerdict;
    readonly durability?: ALDurabilityAlgo;
    readonly onStorageUnavailable?: RallarStorageUnavailablePolicy;
    readonly firstDurationMs?: number;
    /** The room as the page sees it; absent, it holds no snapshot. */
    readonly readRoomSessions?: () => readonly GroupPresenceSession[];
    readonly selectedLifetimeMs?: number;
    readonly firstPlanner?: (message: ALMessage) => ALOutboundDispatchPlan<never>;
    /** The first carrier's signer of a first admission; absent, it commits the frame as read. */
    readonly firstSigner?: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['signAdmittedMessage'];
}

const CACHED_ROSTER_VERSION = 4;
/** A fresh durable admission: the shape both the default first attempt and every later attempt settle as. */
const ADMITTED_VERDICT: ALDeliveryAdmissionVerdict = { kind: 'admitted', durable: true, queuedAttempts: 1 };
const NO_ROUTE_VERDICT: ALDeliveryAdmissionVerdict = { kind: 'unroutable', reason: 'no-route', detail: 'no route' };

interface ChannelAttempt {
    readonly carrier: 'rtc' | 'ws';
    readonly message: ALMessage;
}

interface ChannelFixture {
    readonly originalRoom: GroupRef;
    readonly attempts: readonly ChannelAttempt[];
    readonly settlements: BrowserDeliverySettlements.Carriers;
    readonly channel: RallarTypedMessageChannel<{ action: string; }>;
}

/** RTC's receipt over b and c, of which b has confirmed. */
function toReceiptOfB({ msgId, traceId }: { readonly msgId: string; readonly traceId: string; }): ALDeliverySettlement {
    return {
        kind: 'acknowledgement',
        msgId,
        traceId,
        carrier: 'rtc',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: ['b'],
        unconfirmedHopPeerIds: ['c'],
        expectedRecipientPeerIds: ['b', 'c'],
        confirmedRecipientPeerIds: ['b'],
        unconfirmedRecipientPeerIds: ['c'],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: false
    };
}

/** The presence `session@stay` names. */
function toPresenceSession(presence: string): GroupPresenceSession {
    const [sessionId, stay] = presence.split('@') as [string, string];
    return {
        applicationId: 'app',
        workspaceId: 'workspace',
        groupId: 'room-1',
        sessionId,
        principalId: sessionId,
        generationId: `page-${stay}`,
        generationVersion: Number(stay),
        connectionGenerationId: `socket-${stay}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        connectedAtEpochMs: Number(stay),
        lastHeartbeatAtEpochMs: Number(stay),
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function createChannel(input: ChannelInput): ChannelFixture {
    const admission = new ChannelAdmission(input);
    const context = createDefaultApiMiddlewareTestDouble({
        serverTime: createDefaultBrowserServerClockFixture(input.serverNowMs),
        middleware: {
            rtcRxStreamer: { enqueueOutboxIfAbsent: (message) => admission.admit('rtc', message) },
            webSocketQueueBox: { enqueueOutboxIfAbsent: (message) => admission.admit('ws', message) }
        }
    });
    const inputValidator = new BrowserMessageInputValidator({ readMaxPayloadBytes: () => 64 * 1024 });
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const sender = new BrowserRallarMessageSender({
        edgeOrderStreams: new EdgeOrderSendStreams({
            newStreamId: () => crypto.randomUUID(),
            maxStreams: 256,
            acknowledgedSettleMs: 500
        }),
        sessionDeliveries,
        creation: {
            createUnicast: newALUnicastMessage,
            createMulticast: newALMulticastMessage,
            createBroadcast: newALBroadcastMessage,
            createPrincipalBroadcast: newALPrincipalBroadcastMessage,
            newResourceId: crypto.randomUUID.bind(crypto)
        },
        deliveries,
        dispatch: new BrowserRallarMessageDispatch({
            deliveries,
            sessionDeliveries,
            publicationStages: new BrowserPublicationStages(),
            readRoomSessions: input.readRoomSessions ?? (() => []),
            readPublicationPermissions: () => undefined
        }),
        inputValidator,
        connect: async () => context,
        requireSession: () => context.session,
        resolveDefaultRoom: () => admission.currentRoom,
        resolveCurrentRoomRef: () => admission.currentRoom,
        toRoomId: (room) => typeof room === 'string' ? room : room?.groupId,
        resolveRoomRef: (room) => typeof room === 'string' ? { ...admission.originalRoom, groupId: room } : room,
        resolveRoomSendFence: (_room, explicit) => ({ minSnapshotVersion: explicit, rosterVersion: CACHED_ROSTER_VERSION })
    });
    const channels = new BrowserTypedMessageChannels({
        inputValidator,
        sender,
        rtc: { onMessage: () => () => {} },
        ws: { onMessage: () => () => {} },
        recoveryOwners: new BrowserChannelRecoveryOwners(),
        topicSubscriptions: {
            hold: () => {
                throw new Error('No channel in this test subscribes.');
            }
        },
        edgeOrder: { declareEdgeOrder: () => {} }
    });
    return {
        originalRoom: admission.originalRoom,
        attempts: admission.attempts,
        settlements: epoch.settlements,
        channel: channels.channel<{ action: string; }>({
            topicId: 'room.ready',
            typeId: 'ready',
            purpose: 'notification',
            access: 'members',
            durability: input.durability,
            onStorageUnavailable: input.onStorageUnavailable
        })
    };
}

function freezeMessage(message: ALMessage): void {
    Object.freeze(message.id);
    Object.freeze(message.route);
    Object.freeze(message.payload);
    Object.freeze(message.constraints);
    Object.freeze(message.ordering);
    Object.freeze(message.delivery);
    Object.freeze(message.forwarding);
    if (message.targets?.mode === 'multicast' || message.targets?.mode === 'broadcast') {
        Object.freeze(message.targets.groupRef);
    }
    Object.freeze(message.targets);
    Object.freeze(message);
}

/** The room multicast an RTC origin froze as a granted publication: one recipient, and the mark its proof signs. */
function toGrantedFrozenMessage(msg: ALMessage): ALMessage {
    return msg.targets?.mode === 'multicast'
        ? { ...msg, targets: { ...msg.targets, recipientPeerIds: ['b'], snapshotVersion: 4, granted: true } }
        : msg;
}

class ChannelAdmission {
    readonly originalRoom: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-one' };
    currentRoom = this.originalRoom;
    readonly attempts: ChannelAttempt[] = [];
    private readonly input: ChannelInput;
    private readonly firstRuntime: ALOutboundMessageRuntime<OutboundTestPayload> | undefined;

    constructor(input: ChannelInput) {
        this.input = input;
        this.firstRuntime = input.firstPlanner
            ? createDefaultOutboundTestRuntime({
                nowMs: input.serverNowMs,
                volatileStores: createVolatileOutboundTestStores(input.serverNowMs),
                planOutgoingMessage: input.firstPlanner,
                signAdmittedMessage: input.firstSigner,
                sendPreparedMessage: async () => {
                    throw new Error('No-route planner must not transmit');
                }
            })
            : undefined;
    }

    async admit(carrier: 'rtc' | 'ws', message: ALMessage): Promise<ALOutboundEnqueueResult> {
        freezeMessage(message);
        this.attempts.push({ carrier, message });
        this.currentRoom = { ...this.originalRoom, groupId: 'room-two' };
        vi.setSystemTime(Date.now() + (this.input.firstDurationMs ?? 0));
        if (this.attempts.length === 1 && this.firstRuntime) {
            return await this.firstRuntime.enqueueIfAbsent(message);
        }
        const admitted = this.input.selectedLifetimeMs === undefined || this.attempts.length !== 1 ? message : {
            ...message,
            constraints: { ...message.constraints, expiresAtMs: message.id.ts + this.input.selectedLifetimeMs }
        };
        const verdict = this.attempts.length === 1 ? this.input.firstVerdict : ADMITTED_VERDICT;
        return { verdict, message: admitted, entries: [], trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(admitted) };
    }
}
