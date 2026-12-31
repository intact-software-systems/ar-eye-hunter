import type { BrowserTypedChannelPolicy } from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { computeALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_PUBLICATION_POLICY_LIMITS, type ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { toALPublicationStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import { AL_LIVE_CHANNEL_TTL_MS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { validateWsQueueBoxServerMessageKeys } from '@shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { WIDEST_FIXED_LIST } from '../../../shared/al-contracts/publication/widest-fixed-list.ts';
import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from '../browser-message-sender-fixture.ts';

const START_MS = 1_760_000_000_000;
/** A cadence no test outlives, so every value staged after a lane's first opportunity waits for the next one. */
const LIVE_POLICY: ALPublicationPolicy = { cadenceMs: 60_000, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } };
/** A boundary inside a live value's 1 s deadline, for a test that runs the lane's next opportunity. */
const NEXT_BOUNDARY_POLICY: ALPublicationPolicy = { ...LIVE_POLICY, cadenceMs: 500 };

interface LiveSendFixture extends ReturnType<typeof createBrowserMessageSenderFixture> {
    readonly engine: InboxOutboxEngine;
    readonly middleware: ApiMiddleware;
    /** Every envelope the RTC carrier admitted, in admission order. */
    readonly admitted: ALMessage[];
}

/**
 * The fixture's dispatch and registry, the envelope builders and the engine all read `Date.now`; one frozen clock
 * keeps every value inside its 1 s deadline however long the test runner stalls between the send and the pass.
 */
function createLiveSendFixture(): LiveSendFixture {
    vi.useFakeTimers({ toFake: ['Date'], now: START_MS });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const engine = new InboxOutboxEngine({
        nowEpochMs: () => Date.now(),
        random: () => 0.5,
        reportTaskFailure: () => undefined
    });
    const middleware = createDefaultApiMiddlewareTestDouble({ middleware: { qboxEngine: engine } });
    const fixture = createBrowserMessageSenderFixture(undefined, undefined, middleware);
    const admitted: ALMessage[] = [];
    middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent = async (message: ALMessage) => {
        admitted.push(message);
        return await Promise.resolve(toQueuedMessageAdmission(message));
    };
    return { ...fixture, engine, middleware, admitted };
}

function toLiveChannel(publication: ALPublicationPolicy): BrowserTypedChannelPolicy {
    return { purpose: 'live', access: 'members', durability: undefined, onStorageUnavailable: 'refuse', publication, order: undefined };
}

function toPoseSend(resourceId: string, seq: number, text = 'pose') {
    return { typeId: 'arena.pose.v1', roomId: 'room', resourceId, payload: { seq, text } };
}

/** Runs one engine pass and joins the runnable it started: `stop` awaits the work the engine owns. */
async function runEnginePass(engine: InboxOutboxEngine): Promise<void> {
    await engine.runOnce();
    await engine.stop();
}

function admittedMsgIds(fixture: LiveSendFixture): readonly string[] {
    return fixture.admitted.map((message) => message.id.msgId);
}

/**
 * A lane admits the value that finds it idle at once (D469); a lead value of another stream opens it, so the value a
 * test sends next stays staged until the lane's next boundary.
 */
async function openLaneWithLead(fixture: LiveSendFixture, channel: BrowserTypedChannelPolicy): Promise<string> {
    const lead = await fixture.sender.sendRtc(toPoseSend('lead', 0), channel);
    await vi.waitFor(() => expect(admittedMsgIds(fixture)).toEqual([lead.msgId]));
    return lead.msgId;
}

describe('a live channel send', () => {
    it('admits the send that finds its lane idle without an engine pass, and stages the next until the lane\'s next boundary', async () => {
        const fixture = createLiveSendFixture();
        const channel = toLiveChannel(NEXT_BOUNDARY_POLICY);

        const first = await fixture.sender.sendRtc(toPoseSend('entity-1', 1), channel);
        await vi.waitFor(() => expect(first.lifecycle().state).toBe('queued'));
        expect(admittedMsgIds(fixture)).toEqual([first.msgId]);

        const next = await fixture.sender.sendRtc(toPoseSend('entity-2', 1), channel);
        await runEnginePass(fixture.engine);
        expect(next.lifecycle().state).toBe('staged');
        expect(admittedMsgIds(fixture)).toEqual([first.msgId]);

        vi.setSystemTime(START_MS + NEXT_BOUNDARY_POLICY.cadenceMs);
        await runEnginePass(fixture.engine);

        expect(admittedMsgIds(fixture)).toEqual([first.msgId, next.msgId]);
        expect(next.lifecycle().state).toBe('queued');
    });

    it('admits the envelope latest-wins on its stream key, best-effort, unreceipted, volatile and short-lived', async () => {
        const fixture = createLiveSendFixture();

        await fixture.sender.sendRtc(toPoseSend('entity-1', 1), toLiveChannel(LIVE_POLICY));
        await runEnginePass(fixture.engine);

        const [message] = fixture.admitted;
        expect(message.qos?.supersedence).toEqual({
            algo: 'latest-wins',
            opts: { supersedenceKey: toALPublicationStreamKey(message) }
        });
        expect(message.delivery).toMatchObject({ reliability: 'best-effort', ack: 'none' });
        expect(message.qos?.durability).toEqual({ algo: 'volatile' });
        expect(message.constraints?.expiresAtMs).toBe(message.id.ts + AL_LIVE_CHANNEL_TTL_MS);
    });

    it('sends no envelope the smallest drain budget refuses: the smallest one, a world value with the shortest names, is larger', async () => {
        const fixture = createLiveSendFixture();
        const sent: ALMessage[] = [];
        fixture.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent = async (message: ALMessage) => {
            sent.push(message);
            return await Promise.resolve(toQueuedMessageAdmission(message));
        };

        await fixture.sender.sendTyped(
            { typeId: 't', topicId: 'app.t', resourceId: 'r', contextId: 'c', scope: 'world', strategy: 'ws', payload: 0, ttlMs: 1, traceId: 't' },
            toLiveChannel(LIVE_POLICY)
        );
        await runEnginePass(fixture.engine);

        expect(sent).toHaveLength(1);
        const smallest = sent.map((message) =>
            computeALMessageEnvelopeBytes({ ...message, id: { ...message.id, senderId: 's' }, audit: { ...message.audit, createdBy: 's' } }).right
        );
        expect(smallest[0]).toBeGreaterThan(AL_PUBLICATION_POLICY_LIMITS.minDrainBytes);
    });

    it('admits an envelope narrowed to 256 sessions whose stream key the WS server\'s id rule passes', async () => {
        const fixture = createLiveSendFixture();

        await fixture.sender.sendRtc(
            { ...toPoseSend('entity-1', 1), recipientPeerIds: WIDEST_FIXED_LIST },
            toLiveChannel(LIVE_POLICY)
        );
        await runEnginePass(fixture.engine);

        const [message] = fixture.admitted;
        expect(message.targets).toMatchObject({ recipientPeerIds: WIDEST_FIXED_LIST });
        expect(validateWsQueueBoxServerMessageKeys(message, WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender.idCharacters))
            .toEqual([]);
    });

    it('leaves a value displaced within the cadence superseded, and admits only the newest at the opportunity', async () => {
        const fixture = createLiveSendFixture();
        const channel = toLiveChannel(NEXT_BOUNDARY_POLICY);
        const lead = await openLaneWithLead(fixture, channel);

        const first = await fixture.sender.sendRtc(toPoseSend('entity-1', 1), channel);
        const second = await fixture.sender.sendRtc(toPoseSend('entity-1', 2), channel);

        expect(first.lifecycle()).toMatchObject({
            state: 'superseded',
            evidence: { reason: 'A newer live value of the stream displaced it before its opportunity.' }
        });
        expect(second.lifecycle().state).toBe('staged');

        vi.setSystemTime(START_MS + NEXT_BOUNDARY_POLICY.cadenceMs);
        await runEnginePass(fixture.engine);

        expect(admittedMsgIds(fixture)).toEqual([lead, second.msgId]);
    });

    it('settles a staged value failed, skipped as disposed, when its session ends, and never admits it', async () => {
        const fixture = createLiveSendFixture();
        const channel = toLiveChannel(LIVE_POLICY);
        const lead = await openLaneWithLead(fixture, channel);

        const handle = await fixture.sender.sendRtc(toPoseSend('entity-1', 1), channel);
        fixture.sessionDeliveries.endSession(fixture.middleware.session);
        await runEnginePass(fixture.engine);

        expect(handle.lifecycle()).toMatchObject({
            state: 'failed',
            evidence: { failure: { kind: 'skipped', reason: 'disposed' } }
        });
        expect(admittedMsgIds(fixture)).toEqual([lead]);
    });

    it('settles a staged value skipped as disposed when its connect closes, and its stopped engine never admits it', async () => {
        const fixture = createLiveSendFixture();
        const channel = toLiveChannel(LIVE_POLICY);
        const lead = await openLaneWithLead(fixture, channel);

        const handle = await fixture.sender.sendRtc(toPoseSend('entity-1', 1), channel);
        fixture.replaceTransport();
        await fixture.engine.stop();

        expect(handle.lifecycle()).toMatchObject({
            state: 'failed',
            evidence: { failure: { kind: 'skipped', reason: 'disposed' } }
        });
        expect(admittedMsgIds(fixture)).toEqual([lead]);
    });

    it('refuses a value heavier than its channel\'s drain budget oversized, without staging it', async () => {
        const fixture = createLiveSendFixture();
        const narrow = toLiveChannel({ ...LIVE_POLICY, drain: { messages: 8, bytes: 512 } });

        const handle = await fixture.sender.sendRtc(toPoseSend('entity-1', 1, 'x'.repeat(1_024)), narrow);
        await runEnginePass(fixture.engine);

        expect(handle.lifecycle()).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'oversized' } }
        });
        expect(fixture.admitted).toEqual([]);
    });

    it('gives each stream its turn on a carrier whose rate limit takes one value an opportunity', async () => {
        const fixture = createLiveSendFixture();
        const resourceIds = ['entity-1', 'entity-2', 'entity-3'];
        const admitted = await publishRounds(fixture, resourceIds, {
            strategy: 'rtc',
            policy: NEXT_BOUNDARY_POLICY,
            refuse: (_, admittedThisRound) => admittedThisRound === 0 ? undefined : { kind: 'unroutable', reason: 'rate-limited', detail: 'over the rate' }
        });

        // The first refusal is still to come at the second opportunity, which therefore starts at another stream.
        expect(admitted).toEqual(['entity-1', 'entity-3', 'entity-2', 'entity-1', 'entity-3', 'entity-2']);
    });

    it('ends the turn of a stream whose value is refused for its own sake, so it holds up no other', async () => {
        const fixture = createLiveSendFixture();
        const admitted = await publishRounds(fixture, ['refused', 'entity-1', 'entity-2'], {
            strategy: 'rtc',
            policy: { ...NEXT_BOUNDARY_POLICY, drain: { messages: 1, bytes: 65_536 } },
            refuse: (resourceId) => resourceId === 'refused' ? { kind: 'refused', reason: 'unsupported', detail: 'not on this carrier' } : undefined
        });

        expect(admitted).toEqual(['entity-1', 'entity-2', 'entity-1', 'entity-2']);
    });

    it('keeps the turn of a stream a congested WS socket refused, since it would have refused any other', async () => {
        const fixture = createLiveSendFixture();
        const admitted = await publishRounds(fixture, ['map', 'pose'], {
            strategy: 'ws',
            policy: { ...NEXT_BOUNDARY_POLICY, drain: { messages: 1, bytes: 65_536 } },
            refuse: (_, __, round) => round % 2 === 0 ? undefined : { kind: 'refused', reason: 'congested', detail: 'the socket is full' }
        });

        expect(admitted).toEqual(['map', 'pose', 'map']);
    });

    it('ends the turn of a stream whose value WS admitted after the RTC rate limit refused it', async () => {
        const fixture = createLiveSendFixture();
        const admittedOnWs: string[] = [];
        fixture.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent = async (message: ALMessage) => {
            admittedOnWs.push(message.route.resourceId);
            return await Promise.resolve(toQueuedMessageAdmission(message));
        };
        const admittedOnRtc = await publishRounds(fixture, ['entity-1', 'entity-2'], {
            strategy: 'rtc-with-ws-fallback',
            policy: { ...NEXT_BOUNDARY_POLICY, drain: { messages: 1, bytes: 65_536 } },
            refuse: () => ({ kind: 'unroutable', reason: 'rate-limited', detail: 'over the rate' })
        });

        expect(admittedOnRtc).toEqual([]);
        expect(admittedOnWs).toEqual(['entity-1', 'entity-2', 'entity-1', 'entity-2', 'entity-1', 'entity-2']);
    });
});

interface PublishRounds {
    readonly strategy: 'ws' | 'rtc' | 'rtc-with-ws-fallback';
    readonly policy: ALPublicationPolicy;
    /** The first carrier's refusal, given how many values it admitted at this round's opportunity; undefined, it admits. */
    refuse(resourceId: string, admittedThisRound: number, round: number): ALDeliveryAdmissionVerdict | undefined;
}

/** Publishes one value of every stream before each of six opportunities; answers the streams the first carrier admitted, in order. */
async function publishRounds(
    fixture: LiveSendFixture,
    resourceIds: readonly string[],
    rounds: PublishRounds
): Promise<readonly string[]> {
    const admitted: string[] = [];
    let admittedThisRound = 0;
    let round = 0;
    const { rtcRxStreamer, webSocketQueueBox } = fixture.middleware.middleware;
    (rounds.strategy === 'ws' ? webSocketQueueBox : rtcRxStreamer).enqueueOutboxIfAbsent = async (message: ALMessage) => {
        const queued = toQueuedMessageAdmission(message);
        const refusal = rounds.refuse(message.route.resourceId, admittedThisRound, round);
        if (refusal !== undefined) {
            return await Promise.resolve({ ...queued, entries: [], verdict: refusal });
        }
        admittedThisRound += 1;
        admitted.push(message.route.resourceId);
        return await Promise.resolve(queued);
    };
    for (; round < 6; round += 1) {
        vi.setSystemTime(START_MS + round * rounds.policy.cadenceMs);
        admittedThisRound = 0;
        for (const resourceId of resourceIds) {
            await fixture.sender.sendTyped({ ...toPoseSend(resourceId, round), topicId: 'app.arena', strategy: rounds.strategy }, toLiveChannel(rounds.policy));
        }
        await runEnginePass(fixture.engine);
    }
    return admitted;
}
