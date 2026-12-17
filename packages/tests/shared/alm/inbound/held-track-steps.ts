import { vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

/** One arrival, or a move of the clock past which the work due runs. */
export type Step = ALMessage | Readonly<{ advanceMs: number; }>;

export interface Copy {
    readonly seq: number;
    /** The sequence the copy's record names before it: this session's prior, or the WS server's carrier prior. */
    readonly priorSeq: number;
    readonly supersedenceKey?: string;
    readonly ttlMs?: number;
}

export interface Outcome {
    readonly delivered: readonly (number | undefined)[];
    readonly resynchronized: readonly (number | undefined)[];
}

export interface HeldTrackFixtureInput {
    /** The namespace, database and worker name the fixture's stores and lane use. */
    readonly name: string;
    readonly orderingObserver: ALOrderingObserver;
    readonly storage: InboundTestStorage;
    readonly canDispatchMessage?: (msg: ALMessage) => boolean;
    /** Absent, the stores' own minute. */
    readonly orderingTrackTtlMs?: number;
    /** Absent leaves the policy's plan as it stands. */
    readonly plan?: CreateInboundTestRuntimeInput['plan'];
    /** The draw that sets the lane's stretch; absent, `0`, a stretch of 1. */
    readonly stretchDraw?: number;
}

/** The renewal schedule at the fixture's stretch of 1: requests at 1 s, 3 s and 7 s, the last timer ending the gap. */
export const RENEWAL_SCHEDULE: readonly Step[] = [
    { advanceMs: 1_000 },
    { advanceMs: 2_000 },
    { advanceMs: 4_000 },
    { advanceMs: 1_000 },
    { advanceMs: 1_000 }
];

const LANE_RUNS_ON: Step = { advanceMs: 1_000 };

const resynchronizedByFixture = new WeakMap<InboundTestRuntime, (number | undefined)[]>();

export function createHeldTrackFixture(input: HeldTrackFixtureInput): InboundTestRuntime {
    const { name } = input;
    const resynchronized: (number | undefined)[] = [];
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver: input.orderingObserver,
        canDispatchMessage: input.canDispatchMessage,
        plan: input.plan,
        stores: createInboundTestStores({
            namespace: name,
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: name,
            orderingTrackTtlMs: input.orderingTrackTtlMs
        }),
        random: () => input.stretchDraw ?? 0,
        effectWorkerId: name,
        onResyncRequired: (resync) => resynchronized.push(resync.msg.ordering?.seq)
    });
    resynchronizedByFixture.set(fixture, resynchronized);
    return fixture;
}

/** Runs each step, then lets the lane run on for a second, as it does between arrivals. */
export async function runSteps(fixture: InboundTestRuntime, steps: readonly Step[]): Promise<Outcome> {
    for (const step of [...steps, LANE_RUNS_ON]) {
        if ('advanceMs' in step) {
            vi.setSystemTime(Date.now() + step.advanceMs);
        }
        else {
            await fixture.runtime.admitIncomingMessage(step, INBOUND_TEST_SOURCE);
        }
        await runInboundWorkDueNow(fixture);
        await runInboundWorkDueNow(fixture);
    }
    return {
        delivered: fixture.deliveredMessages.map((message) => message.ordering?.seq),
        resynchronized: [...(resynchronizedByFixture.get(fixture) ?? [])]
    };
}

/** One `ordering-skip` a runtime stated: the range it moved past and why. */
export interface StatedSkip {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
}

/** The skips the runtime stated, in the order it stated them. */
export function readSkips(fixture: InboundTestRuntime): readonly StatedSkip[] {
    return fixture.diagnostics.flatMap((event) =>
        event.kind === 'ordering-skip'
            ? [{ fromSeq: event.fromSeq, throughSeq: event.throughSeq, reason: event.reason }]
            : []
    );
}

/** Each gap NACK and repair request the runtime sent, as `<type> <msgId> #<request number>`, in send order. */
export function readGapRequests(fixture: InboundTestRuntime): readonly string[] {
    return readGapRequestControls(fixture).map((control) => `${control.type} ${control.payload.msgId} #${control.payload.gapRequestNumber}`);
}

/** Each gap NACK and repair request the runtime sent, as `<type> #<request number> <from>-<to>...`, in send order. */
export function readGapRequestRanges(fixture: InboundTestRuntime): readonly string[] {
    return readGapRequestControls(fixture).map((control) =>
        [
            `${control.type} #${control.payload.gapRequestNumber}`,
            ...(control.payload.missingRanges ?? []).map((range) => `${range.from}-${range.to}`)
        ].join(' ')
    );
}

function readGapRequestControls(fixture: InboundTestRuntime) {
    return fixture.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        const asks = (control?.type === 'nack' && control.payload.reason === 'gap') ||
            (control?.type === 'repair' && control.payload.reason === 'missing-seq');
        return asks ? [control] : [];
    });
}

/** The copy with its repair turned off by the sender's QoS. */
export function withoutRepair(msg: ALMessage): ALMessage {
    return { ...msg, qos: { ...msg.qos, repair: { algo: 'none' } } } as ALMessage;
}

/** The copy sent best-effort, which a server builder's default and an app's `reliability` option give: no repair. */
export function bestEffort(msg: ALMessage): ALMessage {
    return { ...msg, delivery: { ...msg.delivery!, reliability: 'best-effort' } };
}

/** The sender's room copy at `seq`, frozen to this session, its record naming `priorSeq` as this session's prior. */
export function session(copy: Copy): ALMessage {
    const message = toCopy(copy);
    return { ...message, ordering: { orderingKey: 'chat', seq: copy.seq, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: copy.priorSeq } } };
}

/** The sender's WS-leg copy at `seq` as the WS server receives it, naming `priorSeq` as the last WS send before it. */
export function wsLeg(copy: Copy): ALMessage {
    const message = toCopy(copy);
    return {
        ...message,
        ordering: { orderingKey: 'chat', seq: copy.seq, originPriorSeqByRecipient: {}, carrierPriorSeq: copy.priorSeq }
    };
}

function toCopy(copy: Copy): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(copy.seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(copy.seq) },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: copy.ttlMs ?? 60_000,
            ...(copy.supersedenceKey === undefined ? {} : {
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: copy.supersedenceKey } } }
            })
        }
    });
    return toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(copy.seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
}
