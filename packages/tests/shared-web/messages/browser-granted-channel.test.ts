import type {
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageSendStrategy
} from '@shared-web/browser/rallar-messages.ts';
import type { ALAckMode, ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    type ALDeliveryAdmissionVerdict,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { toGroupPresencePublicationKey } from '@shared/api/group-presence/to-group-presence-publication-key.ts';
import type {
    GroupPublicationGrant,
    GroupPublicationTopicPermissions
} from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRtcGrantedTopicsFixture } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOtherScopeSession,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import {
    createAvailablePublicationCryptoFixture,
    UNAVAILABLE_PUBLICATION_CRYPTO,
    type AvailablePublicationCrypto
} from '../../shared/signature/publication-crypto-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createAuditStampFixture } from '../authoritative-group-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before the fixture loads the modules they replace.
import { toQueuedMessageAdmission } from './browser-message-sender-fixture.ts';

interface FeedItem {
    readonly text: string;
}

/** One carrier admission port a send reached and the verdict it answered: the effect log every test asserts as a value. */
interface CarrierAdmission {
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
    readonly verdict: ALDeliveryAdmissionVerdict['kind'];
}

/** Either carrier's admission port; the RTC one also takes its carrier-gap mode. */
interface CarrierAdmissionPort {
    enqueueOutboxIfAbsent(message: ALMessage, carrierGap: RtcCarrierGapAdmission): Promise<ALOutboundEnqueueResult>;
}

/** A receipted send whose RTC receipt runs out with `exhausted`, and the server's refusal of its WS leg. */
interface RunOutThenRefused {
    readonly shape: string;
    /** The addressee; absent, the room. */
    readonly peerId: string | undefined;
    readonly exhausted: ExhaustedReceiptRecipients;
    readonly refusal: 'no-publish-grant' | 'unauthorized';
}

/** The session is `a` of the room of `a`, `b` and `c`, the origin the RTC overlay fixture names. */
const ROOM_REF = ORIGIN_ROOM;
const SESSION_ID = 'a';
const GRANTED_TOPIC_ID = 'room.granted-feed';
const NAMED_TOPIC_ID = 'room.granted.stage.show';
const PUBLISHER: GroupPublicationTopicPermissions = { publish: true, subscribe: false };
const SUBSCRIBER: GroupPublicationTopicPermissions = { publish: false, subscribe: true };
const PUBLISHER_AND_SUBSCRIBER: GroupPublicationTopicPermissions = { publish: true, subscribe: true };

/** The server declares the room topic and one world topic granted; only that makes either granted at the page. */
const GRANTED_TOPICS: Partial<RallarServerWsTopicPolicy> = {
    topics: [
        { topicId: GRANTED_TOPIC_ID, participation: 'granted', fanout: 'outbox' },
        { topicId: 'app.granted-feed', participation: 'granted', fanout: 'outbox' }
    ]
};

/**
 * The addressees RTC cannot reach with a receipted granted unicast, and the cached room that says so: `c` with its grant
 * row dropped; the sender's own session, which here holds `subscribe` so only the self check can refuse it; and `c`
 * holding `subscribe` with its session row in another workspace, which its room's authority refuses.
 */
const UNREACHABLE_PEERS: readonly [string, string, (crypto: AvailablePublicationCrypto) => GroupSnapshot][] = [
    ['a session without subscribe', 'c', (crypto) => toWithoutGrantRow(createRoomSnapshot(PUBLISHER, crypto), 'c')],
    ['its own session', SESSION_ID, (crypto) => createRoomSnapshot(PUBLISHER_AND_SUBSCRIBER, crypto)],
    ['a holder its room does not admit', 'c', (crypto) => toOtherScopeSession(createRoomSnapshot(PUBLISHER, crypto), 'c')]
];

/**
 * Receipted sends under `rtc-with-ws-fallback` whose RTC receipt runs out, so they hand over to WS, where the server
 * refuses the leg. An addressee that holds `subscribe` with no active subscription answers `not-subscribed`, so the
 * receipt records it outside. A publication whose sender has not read its revoke is answered by no hop, since a hop
 * that has read it drops the frame, so every recipient stays unconfirmed; the page still reads its `publish`.
 */
const RUN_OUT_THEN_REFUSED: readonly RunOutThenRefused[] = [
    {
        shape:
            'a peer-addressed receipted send under rtc-with-ws-fallback to a subscribe holder with no active subscription runs out on RTC, hands over to WS and ends on the server\'s unauthorized',
        peerId: 'c',
        exhausted: { unconfirmedPeerIds: [], outsideAudiencePeerIds: ['c'] },
        refusal: 'unauthorized'
    },
    {
        shape:
            'a receipted publication under rtc-with-ws-fallback whose sender has not read its revoke runs out on RTC, hands over to WS and ends on the server\'s no-publish-grant',
        peerId: undefined,
        exhausted: { unconfirmedPeerIds: ['b', 'c'], outsideAudiencePeerIds: [] },
        refusal: 'no-publish-grant'
    }
];

const mocks = getRallarFacadeMocks();
let admissions: CarrierAdmission[] = [];

installFakeBroadcastChannelPerTest();

describe('a granted typed channel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: SESSION_ID, clientId: SESSION_ID },
            middleware: { wsTopicPolicy: GRANTED_TOPICS }
        });
        admissions = recordCarrierAdmissions();
    });

    it('a definition without access is refused at $.access with invalid-access', () => {
        const { access: _access, ...definition } = toGrantedDefinition();

        expect(() => createRallarTestFacade().messages.room(definition as RallarRoomMessageChannelDefinition))
            .toThrow(expect.objectContaining({
                name: 'RallarValidationError',
                issues: [expect.objectContaining({ path: '$.access', code: 'invalid-access' })]
            }));
    });

    it('a granted channel without topicId is refused at $.topicId with missing-topic-id', () => {
        const { topicId: _topicId, ...definition } = toGrantedDefinition();

        expect(() => createRallarTestFacade().messages.channel(definition)).toThrow(expect.objectContaining({
            name: 'RallarValidationError',
            issues: [expect.objectContaining({ path: '$.topicId', code: 'missing-topic-id' })]
        }));
    });

    it('onRtc on a granted channel throws the unsupported issue: its RTC copies reach subscribe(listener) only', () => {
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        expect(() => channel.onRtc(() => {})).toThrow(expect.objectContaining({
            name: 'RallarValidationError',
            issues: [expect.objectContaining({
                path: '$.access',
                code: 'unsupported',
                message: 'A granted channel\'s RTC copies reach subscribe(listener) only; onRtc is not offered.'
            })]
        }));
        expect(() => channel.onWs(() => {})).not.toThrow();
    });

    it.each<RallarTypedMessageSendStrategy>(['rtc', 'rtc-with-ws-fallback'])(
        'an ack: none room send under %s is admitted on RTC carrying its origin\'s proof',
        async (strategy) => {
            const crypto = await createAvailablePublicationCryptoFixture();
            wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
            const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

            const handle = await channel.send({ text: strategy }, { strategy, ack: 'none' });

            expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(admissions).toMatchObject([{
                carrier: 'rtc',
                verdict: 'admitted',
                message: { route: { topicId: GRANTED_TOPIC_ID }, proof: { alg: 'ES256', keyId: crypto.keyPair.keyId } }
            }]);
        }
    );

    it('a sendRtc with ack: none is admitted on RTC carrying its origin\'s proof', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.sendRtc({ text: 'sendRtc' }, { ack: 'none' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions).toMatchObject([{
            carrier: 'rtc',
            verdict: 'admitted',
            message: { route: { topicId: GRANTED_TOPIC_ID }, proof: { alg: 'ES256', keyId: crypto.keyPair.keyId } }
        }]);
    });

    it.each<RallarTypedMessageSendStrategy>(['rtc', 'rtc-with-ws-fallback'])(
        'an ack: receiver room send under %s is admitted on RTC first, carrying its origin\'s proof and frozen to the subscribers',
        async (strategy) => {
            const crypto = await createAvailablePublicationCryptoFixture();
            wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
            const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

            const handle = await channel.send({ text: 'receipt' }, { strategy, ack: 'receiver' });

            expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(admissions).toMatchObject([{
                carrier: 'rtc',
                verdict: 'admitted',
                message: {
                    delivery: { ack: 'receiver' },
                    targets: { mode: 'multicast', recipientPeerIds: ['b', 'c'] },
                    proof: { alg: 'ES256', keyId: crypto.keyPair.keyId }
                }
            }]);
        }
    );

    it.each<ALAckMode>(['none', 'receiver'])('a room send under ws-then-rtc with ack: %s is admitted on WS only', async (ack) => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot(PUBLISHER, undefined)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'ws-then-rtc' }, { strategy: 'ws-then-rtc', ack });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, message }) => [carrier, message.route.topicId])).toEqual([
            ['ws', GRANTED_TOPIC_ID]
        ]);
    });

    it.each<RallarTypedMessageSendStrategy>(['rtc', 'rtc-with-ws-fallback'])(
        'a peer-addressed send under %s is admitted on RTC carrying its origin\'s proof, frozen to the peer',
        async (strategy) => {
            const crypto = await createAvailablePublicationCryptoFixture();
            wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
            const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

            const handle = await channel.send({ text: 'peer' }, { strategy, peerId: 'b', ack: 'none' });

            expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(admissions).toMatchObject([{
                carrier: 'rtc',
                verdict: 'admitted',
                message: {
                    targets: { mode: 'multicast', recipientPeerIds: ['b'], snapshotVersion: 3 },
                    proof: { alg: 'ES256', keyId: crypto.keyPair.keyId }
                }
            }]);
        }
    );

    it.each(UNREACHABLE_PEERS)(
        'a peer-addressed receipted send to %s under rtc settles rejected refused/unauthorized, with no WS leg',
        async (_name, peerId, toSnapshot) => {
            const crypto = await createAvailablePublicationCryptoFixture();
            wireRtcOverlay(crypto, toSnapshot(crypto));
            const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

            const handle = await channel.send({ text: 'peer' }, { strategy: 'rtc', peerId, ack: 'receiver' });

            expect((await handle.wait()).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: {
                    failure: { kind: 'refused', reason: 'unauthorized' },
                    attempts: [],
                    relayRejection: undefined,
                    carrierFallback: undefined
                }
            });
            expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'refused']]);
        }
    );

    it.each(UNREACHABLE_PEERS)(
        'a peer-addressed receipted send to %s under rtc-with-ws-fallback moves the unicast to WS at admission and ends on the server\'s unauthorized',
        async (_name, peerId, toSnapshot) => {
            const crypto = await createAvailablePublicationCryptoFixture();
            wireRtcOverlay(crypto, toSnapshot(crypto));
            const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
            const handle = await channel.send({ text: 'peer' }, { strategy: 'rtc-with-ws-fallback', peerId, ack: 'receiver' });
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

            mocks.deliverySettlements!.ws(toServerRefusal(handle.msgId, 'unauthorized'));

            expect(admissions.map(({ carrier, verdict, message }) => [carrier, verdict, message.targets])).toEqual([
                ['rtc', 'unroutable', { mode: 'unicast', toPeerId: peerId, groupRef: ROOM_REF }],
                ['ws', 'admitted', { mode: 'unicast', toPeerId: peerId, groupRef: ROOM_REF }]
            ]);
            expect((await handle.wait()).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: {
                    failure: { kind: 'relay-rejected' },
                    relayRejection: { relay: 'trusted-server', reason: 'unauthorized' },
                    attempts: [{ carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' }],
                    carrierFallback: undefined
                }
            });
        }
    );

    it('a peer-addressed receipted send under rtc-with-ws-fallback to a session the cached room shows without subscribe ends acknowledged on WS when the server delivers it', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, toWithoutGrantRow(createRoomSnapshot(PUBLISHER, crypto), 'c'));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
        const handle = await channel.send({ text: 'stale' }, { strategy: 'rtc-with-ws-fallback', peerId: 'c', ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        mocks.deliverySettlements!.ws(toServerReceipt(handle.msgId, 'c'));

        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'unroutable'], ['ws', 'admitted']]);
        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'acknowledged',
            evidence: {
                failure: undefined,
                attempts: [{ carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' }],
                carrierFallback: undefined
            }
        });
    });

    it('a peer-addressed send asking no receipt under rtc to a session the cached room shows without subscribe ends failed unroutable/no-route, with no WS leg', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, toWithoutGrantRow(createRoomSnapshot(PUBLISHER, crypto), 'c'));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'none' }, { strategy: 'rtc', peerId: 'c', ack: 'none' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'failed',
            evidence: {
                failure: { kind: 'unroutable', reason: 'no-route' },
                attempts: [{ carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' }],
                relayRejection: undefined,
                carrierFallback: undefined
            }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'unroutable']]);
    });

    it('a listed send under rtc-with-ws-fallback is admitted on RTC, not WS', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send(
            { text: 'listed' },
            { strategy: 'rtc-with-ws-fallback', recipientPeerIds: ['b'], ack: 'none' }
        );

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions).toMatchObject([{
            carrier: 'rtc',
            verdict: 'admitted',
            message: {
                targets: { recipientPeerIds: ['b'] },
                proof: { alg: 'ES256', keyId: crypto.keyPair.keyId }
            }
        }]);
    });

    it('an exclusions-only send under rtc-with-ws-fallback is refused by the RTC carrier and admitted on WS', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send(
            { text: 'exclusions' },
            { strategy: 'rtc-with-ws-fallback', exceptPeerIds: ['c'], ack: 'none' }
        );

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, verdict, message }) => [carrier, verdict, message.id.msgId])).toEqual([
            ['rtc', 'refused', handle.msgId],
            ['ws', 'admitted', handle.msgId]
        ]);
    });

    it('a peer-addressed granted send under ws-then-rtc is admitted on WS only', async () => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot(PUBLISHER, undefined)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'peer' }, { strategy: 'ws-then-rtc', peerId: 'b', ack: 'none' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, message }) => [carrier, message.route.topicId])).toEqual([
            ['ws', GRANTED_TOPIC_ID]
        ]);
    });

    it.each<[string, (crypto: AvailablePublicationCrypto) => PublicationCrypto, (crypto: AvailablePublicationCrypto) => Promise<GroupSnapshot>]>([
        ['a keyless page', () => UNAVAILABLE_PUBLICATION_CRYPTO, async (crypto) => createRoomSnapshot(PUBLISHER, crypto)],
        [
            'a page its snapshot names by an older keyId',
            (crypto) => crypto,
            async () => createRoomSnapshot(PUBLISHER, await createAvailablePublicationCryptoFixture())
        ]
    ])('%s is refused by the RTC carrier before admission and the same handle is admitted on WS', async (_name, toCrypto, toSnapshot) => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(toCrypto(crypto), await toSnapshot(crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'fallback' }, { strategy: 'rtc-with-ws-fallback', ack: 'none' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, verdict, message }) => [carrier, verdict, message.id.msgId, message.proof])).toEqual([
            ['rtc', 'refused', handle.msgId, undefined],
            ['ws', 'admitted', handle.msgId, undefined]
        ]);
    });

    it('a keyless page\'s room send under rtc settles rejected with the carrier\'s refused/unsupported', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(UNAVAILABLE_PUBLICATION_CRYPTO, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'keyless' }, { strategy: 'rtc', ack: 'none' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'refused']]);
    });

    it('messages.rtc.send on a topic the server declares granted, without a cached publish, settles rejected with refused/no-publish-grant', async () => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot({ publish: false, subscribe: true }, undefined)]);

        const handle = await createRallarTestFacade().messages.rtc.send(toLaneSend('none'));

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' } }
        });
        expect(admissions).toEqual([]);
    });

    it('messages.rtc.send on a topic the server declares granted, with a cached publish, asking a receipt, is admitted on RTC carrying its origin\'s proof', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));

        const handle = await createRallarTestFacade().messages.rtc.send(toLaneSend('receiver'));

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions).toMatchObject([{
            carrier: 'rtc',
            verdict: 'admitted',
            message: { delivery: { ack: 'receiver' }, proof: { alg: 'ES256', keyId: crypto.keyPair.keyId } }
        }]);
    });

    it('messages.rtc.send on a topic the server declares granted, with no room cached, asking a receipt, reaches the RTC carrier', async () => {
        const handle = await createRallarTestFacade().messages.rtc.send(toLaneSend('receiver'));

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, message }) => [carrier, message.delivery?.ack])).toEqual([['rtc', 'receiver']]);
    });

    it('a send without a cached publish grant settles rejected with refused/no-publish-grant before any leg', async () => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot({ publish: false, subscribe: true }, undefined)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handles = [await channel.send({ text: 'no grant' }), await channel.sendWs({ text: 'no grant' })];

        for (const handle of handles) {
            expect((await handle.wait()).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' } }
            });
        }
        expect(admissions).toEqual([]);
    });

    it('a send whose principal holds no grant row in the cached snapshot is refused no-publish-grant', async () => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot(undefined, undefined)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.sendWs({ text: 'no row' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' } }
        });
        expect(admissions).toEqual([]);
    });

    it('a granted channel\'s world send takes WS, names no room and is refused unsupported before any leg', async () => {
        const { roomRef: _roomRef, ...definition } = { ...toGrantedDefinition(), topicId: 'app.granted-feed' };
        const channel = createRallarTestFacade().messages.channel<FeedItem>(definition);

        const handle = await channel.send({ text: 'world' }, { scope: 'world', ack: 'none' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        expect(admissions).toEqual([]);
    });

    it('a raw WS send and a members channel\'s WS send on a topic the server declares granted naming no room are refused unsupported before any leg', async () => {
        const facade = createRallarTestFacade();
        const { roomRef: _roomRef, ...definition } = { ...toGrantedDefinition(), topicId: 'app.granted-feed' };

        const handles = [
            await facade.messages.ws.send({
                typeId: 'room.granted-feed.v1',
                topicId: 'app.granted-feed',
                payload: { text: 'raw' },
                scope: 'world',
                ack: 'none'
            }),
            await facade.messages.channel<FeedItem>({ ...definition, access: 'members' })
                .sendWs({ text: 'members' }, { scope: 'world', ack: 'none' })
        ];

        for (const handle of handles) {
            expect((await handle.wait()).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
            });
        }
        expect(admissions).toEqual([]);
    });

    it('a send with a cached publish grant reaches the WS leg', async () => {
        setRallarFacadeRoomSnapshots([createRoomSnapshot(PUBLISHER, undefined)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.sendWs({ text: 'granted' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions).toMatchObject([{
            carrier: 'ws',
            message: { route: { topicId: GRANTED_TOPIC_ID }, targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM_REF } }
        }]);
    });

    it('with no cached snapshot the RTC carrier cannot sign the send and the server decides over WS', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        const overlay = wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        overlay.groups.delete('room');
        setRallarFacadeRoomSnapshots([]);
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'server decides' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, verdict, message }) => [carrier, verdict, message.route.topicId])).toEqual([
            ['rtc', 'refused', GRANTED_TOPIC_ID],
            ['ws', 'admitted', GRANTED_TOPIC_ID]
        ]);
    });

    it('a revoke the page sees between the RTC refusal and the WS admission ends the handle rejected no-publish-grant, with no WS leg', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(UNAVAILABLE_PUBLICATION_CRYPTO, createRoomSnapshot(PUBLISHER, crypto));
        revokeAfterRtcAdmission(createRoomSnapshot(SUBSCRIBER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());

        const handle = await channel.send({ text: 'revoked' }, { strategy: 'rtc-with-ws-fallback', ack: 'receiver' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' } }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'refused']]);
    });

    it('a revoke only the server has seen ends the handed-over WS leg rejected by the server\'s no-publish-grant refusal', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(UNAVAILABLE_PUBLICATION_CRYPTO, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
        const handle = await channel.send({ text: 'server' }, { strategy: 'rtc-with-ws-fallback', ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        mocks.deliverySettlements!.ws(toServerRefusal(handle.msgId, 'no-publish-grant'));

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { relayRejection: { relay: 'trusted-server', reason: 'no-publish-grant' } }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'refused'], ['ws', 'admitted']]);
    });

    it('a revoke after the RTC admission ends the handle rejected at the origin\'s next retry, handing nothing to WS', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        const overlay = wireRtcOverlay(
            crypto,
            createRoomSnapshot(PUBLISHER, crypto),
            (settlement) => mocks.deliverySettlements?.rtc(settlement)
        );
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
        const handle = await channel.send({ text: 'admitted' }, { strategy: 'rtc-with-ws-fallback', ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const revoked = createRoomSnapshot(SUBSCRIBER, crypto);
        overlay.groups.accept('room', revoked);
        setRallarFacadeRoomSnapshots([revoked]);

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' }, carrierFallback: undefined }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'admitted']]);
    });

    it('a receipt that runs out on RTC after a revoke hands over to a WS re-admission the cached snapshot refuses', async () => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
        const handle = await channel.send({ text: 'exhausted' }, { strategy: 'rtc-with-ws-fallback', ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        setRallarFacadeRoomSnapshots([createRoomSnapshot(SUBSCRIBER, crypto)]);
        mocks.deliverySettlements!.rtc(toReceiptExhausted(handle.msgId, { unconfirmedPeerIds: ['b', 'c'], outsideAudiencePeerIds: [] }));

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' }, carrierFallback: { reason: 'receipt-exhausted' } }
        });
        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'admitted']]);
    });

    it.each(RUN_OUT_THEN_REFUSED)('$shape', async ({ peerId, exhausted, refusal }) => {
        const crypto = await createAvailablePublicationCryptoFixture();
        wireRtcOverlay(crypto, createRoomSnapshot(PUBLISHER, crypto));
        const channel = createRallarTestFacade().messages.room<FeedItem>(toGrantedDefinition());
        const handle = await channel.send({ text: 'run out' }, { strategy: 'rtc-with-ws-fallback', peerId, ack: 'receiver' });
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        mocks.deliverySettlements!.rtc(toReceiptExhausted(handle.msgId, exhausted));
        await vi.waitFor(() => expect(admissions).toHaveLength(2));
        mocks.deliverySettlements!.ws(toServerRefusal(handle.msgId, refusal));

        expect(admissions.map(({ carrier, verdict }) => [carrier, verdict])).toEqual([['rtc', 'admitted'], ['ws', 'admitted']]);
        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: {
                failure: { kind: 'relay-rejected' },
                relayRejection: { relay: 'trusted-server', reason: refusal },
                carrierFallback: { reason: 'receipt-exhausted' }
            }
        });
    });
});

describe('a topic under room.granted. that the advertised policy does not list (D1515)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: SESSION_ID, clientId: SESSION_ID },
            middleware: { wsTopicPolicy: { topics: [], allowImplicitUserTopics: true } }
        });
        admissions = recordCarrierAdmissions();
    });

    it.each(['granted', 'members'] as const)('refuses a principal without publish no-publish-grant on a %s channel, reaching no carrier', async (access) => {
        setRallarFacadeRoomSnapshots([withTopicGrant(NAMED_TOPIC_ID, SUBSCRIBER)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>({ ...toGrantedDefinition(), topicId: NAMED_TOPIC_ID, access });

        const handle = await channel.sendWs({ text: 'refused' });

        expect((await handle.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'no-publish-grant' }, attempts: [] }
        });
        expect(admissions).toEqual([]);
    });

    it('takes the send of a granted channel whose principal holds publish', async () => {
        setRallarFacadeRoomSnapshots([withTopicGrant(NAMED_TOPIC_ID, PUBLISHER)]);
        const channel = createRallarTestFacade().messages.room<FeedItem>({ ...toGrantedDefinition(), topicId: NAMED_TOPIC_ID });

        const handle = await channel.sendWs({ text: 'taken' });

        expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(admissions.map(({ carrier, message }) => [carrier, message.route.topicId])).toEqual([['ws', NAMED_TOPIC_ID]]);
    });
});

/** The room where the session's principal holds `permissions` on the topic. */
function withTopicGrant(topicId: string, permissions: GroupPublicationTopicPermissions): GroupSnapshot {
    const grant = { ...toGrantRow(SESSION_ID, permissions), topics: { [topicId]: permissions } };
    return { ...createRoomSnapshot(undefined, undefined), publicationGrants: [grant] };
}

function toLaneSend(ack: ALAckMode) {
    return { typeId: 'room.granted-feed.v1', topicId: GRANTED_TOPIC_ID, roomRef: ROOM_REF, payload: { text: 'lane' }, ack };
}

function toGrantedDefinition(): RallarRoomMessageChannelDefinition {
    return {
        topicId: GRANTED_TOPIC_ID,
        typeId: 'room.granted-feed.v1',
        roomRef: ROOM_REF,
        purpose: 'notification',
        access: 'granted'
    };
}

/**
 * The room of `a`, `b` and `c`, where `b` and `c` may subscribe to the granted topic; `permissions` is `a`'s grant row
 * on it, or none, and `registered` the page key `a`'s presence row attests, or none.
 */
function createRoomSnapshot(
    permissions: GroupPublicationTopicPermissions | undefined,
    registered: AvailablePublicationCrypto | undefined
): GroupSnapshot {
    const snapshot = createOriginSnapshot([SESSION_ID, 'b', 'c'], 3);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) =>
            session.sessionId === SESSION_ID && registered !== undefined
                ? { ...session, publicationKey: toGroupPresencePublicationKey(registered) }
                : session
        ),
        publicationGrants: [
            ...(permissions === undefined ? [] : [toGrantRow(SESSION_ID, permissions)]),
            toGrantRow('b', SUBSCRIBER),
            toGrantRow('c', SUBSCRIBER)
        ]
    };
}

/** The same room with `principalId`'s grant row on the granted topic dropped: it holds no `subscribe`. */
function toWithoutGrantRow(snapshot: GroupSnapshot, principalId: string): GroupSnapshot {
    return { ...snapshot, publicationGrants: snapshot.publicationGrants.filter((grant) => grant.principalId !== principalId) };
}

function toGrantRow(principalId: string, permissions: GroupPublicationTopicPermissions): GroupPublicationGrant {
    return { ...ROOM_REF, principalId, topics: { [GRANTED_TOPIC_ID]: permissions }, updated: createAuditStampFixture(2, 'creator') };
}

/**
 * The page's RTC overlay over the cached room, signing with `publicationCrypto`; its admissions join the log. Its
 * accepted overlay is the one the browser's room send names.
 */
function wireRtcOverlay(
    publicationCrypto: PublicationCrypto,
    snapshot: GroupSnapshot,
    onSettlement?: (settlement: ALDeliverySettlement) => void
): RtcOriginOverlayFixture {
    setRallarFacadeRoomSnapshots([snapshot]);
    const overlay = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: ['b', 'c'],
        grantedTopics: createRtcGrantedTopicsFixture([GRANTED_TOPIC_ID]),
        publicationCrypto,
        onSettlement
    });
    const overlayId = toScopedOverlayId(ROOM_REF);
    overlay.overlays.accept(overlayId, { ...createOriginOverlay(['b', 'c']), overlayId });
    mocks.apiMiddleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent = async (message, carrierGap) => {
        const result = await overlay.manager.enqueueLegIfAbsent(message, carrierGap);
        admissions.push({ carrier: 'rtc', message: result.message, verdict: result.verdict.kind });
        return result;
    };
    return overlay;
}

/** The page's cached snapshot turns to `revoked` once the RTC carrier answered, before any fallback leg reads it. */
function revokeAfterRtcAdmission(revoked: GroupSnapshot): void {
    const port = mocks.apiMiddleware.middleware.rtcRxStreamer;
    const admit = port.enqueueOutboxIfAbsent;
    port.enqueueOutboxIfAbsent = async (message, carrierGap) => {
        const result = await admit(message, carrierGap);
        setRallarFacadeRoomSnapshots([revoked]);
        return result;
    };
}

/**
 * The WS server's NACK for a granted send, as its relay rejection: `no-publish-grant` for a sender it reads without
 * publish (D487), `unauthorized` for a unicast whose addressee is outside its live audience or is the sender itself.
 */
function toServerRefusal(msgId: string, reason: 'no-publish-grant' | 'unauthorized'): ALDeliverySettlement {
    return {
        kind: 'relay-rejected',
        msgId,
        carrier: 'ws',
        atMs: Date.now(),
        relayRejection: { relay: 'trusted-server', reason },
        detail: `The server relay refused the message: ${reason}.`,
        traceId: 'trace-browser-granted-channel'
    };
}

/** The WS server's receipt of a unicast it delivered to `peerId`. */
function toServerReceipt(msgId: string, peerId: string): ALDeliverySettlement {
    return {
        kind: 'acknowledgement',
        msgId,
        carrier: 'ws',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: [],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: [peerId],
        confirmedRecipientPeerIds: [peerId],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: true,
        traceId: 'trace-browser-granted-channel'
    };
}

/** The recipients an RTC receipt ran out on: still unconfirmed, or answered outside its audience. */
interface ExhaustedReceiptRecipients {
    readonly unconfirmedPeerIds: readonly string[];
    readonly outsideAudiencePeerIds: readonly string[];
}

/** The RTC receipt running out of retries with no recipient confirmed. */
function toReceiptExhausted(msgId: string, recipients: ExhaustedReceiptRecipients): ALDeliverySettlement {
    return {
        kind: 'receipt-exhausted',
        msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedPeerIds: [],
        refusedPeerIds: [],
        unconfirmedPeerIds: recipients.unconfirmedPeerIds,
        outsideAudiencePeerIds: recipients.outsideAudiencePeerIds,
        cause: 'budget',
        detail: 'The receipt ran out of retries after 3 of 3.',
        traceId: 'trace-browser-granted-channel'
    };
}

/** Both carriers' admission ports, admitting every send and logging it in the order the sends reached them. */
function recordCarrierAdmissions(): CarrierAdmission[] {
    const log: CarrierAdmission[] = [];
    const record = (carrier: ALDeliveryCarrier, port: CarrierAdmissionPort) => {
        port.enqueueOutboxIfAbsent = async (message) => {
            const result = toQueuedMessageAdmission(message);
            log.push({ carrier, message, verdict: result.verdict.kind });
            return await Promise.resolve(result);
        };
    };
    record('rtc', mocks.apiMiddleware.middleware.rtcRxStreamer);
    record('ws', mocks.apiMiddleware.middleware.webSocketQueueBox);
    return log;
}
