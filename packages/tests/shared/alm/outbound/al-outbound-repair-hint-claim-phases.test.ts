import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

/** What each store operation and each repair plan costs on the owner's clock, apart enough to name each phase. */
const READ_MS = 1;
const WRITE_MS = 100;
const REPAIR_PLAN_MS = 10_000;

type CommitPhasesEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'commit-phases'; }>;
type EffectDrainEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'effect-drain'; }>;

interface MeasuredHintClaim {
    readonly claim: EffectDrainEvent['claims'][number];
    readonly dispatch: CommitPhasesEvent;
    readonly sends: readonly CommitPhasesEvent[];
}

function toPlan(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 3 }
    };
}

function toOrderedMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`track-seq-${seq}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

function toGapNack(track: readonly ALMessage[]): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-repair-hint-claim-phases' },
        toTestALNackPayload({
            msgId: track[2]!.id.msgId,
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(track[0]!)!,
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }]
        })
    );
}

/**
 * Sends a three-message ordered track, then admits a gap NACK for sequence 2 and runs the hint it commits, while
 * every read and write of the store, and every repair plan, advances the owner's clock by its own cost.
 */
async function measureHintClaim(): Promise<MeasuredHintClaim> {
    let nowMs = Date.now();
    let measuring = false;
    const advance = (ms: number) => {
        if (measuring) {
            nowMs += ms;
        }
    };
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        nowMs: () => nowMs,
        workNowMs: () => nowMs,
        planOutgoingMessage: toPlan,
        planRepairMessage: async (msg) => {
            advance(REPAIR_PLAN_MS);
            return toPlan(msg);
        },
        diagnostics: (event) => events.push(event),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const track = [1, 2, 3].map(toOrderedMessage);
    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    const readWithin = stores.backend.readWithin.bind(stores.backend);
    const write = stores.backend.write.bind(stores.backend);
    vi.spyOn(stores.backend, 'readWithin').mockImplementation(async (read) => {
        advance(READ_MS);
        return await readWithin(read);
    });
    vi.spyOn(stores.backend, 'write').mockImplementation(async (transaction) => {
        advance(WRITE_MS);
        return await write(transaction);
    });

    measuring = true;
    expect(await runtime.acceptControlMessage(toGapNack(track), 'peer')).toEqual({ kind: 'committed' });
    // Real-time turns until the batch that claims the hint reports it.
    const isHintDrained = () => events.some((event) => event.kind === 'effect-drain' && event.claims.some((claim) => claim.payloadKind === 'repair-hint'));
    for (let tries = 0; !isHintDrained() && tries < 200; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    measuring = false;

    const claim = events
        .flatMap((event) => event.kind === 'effect-drain' ? event.claims : [])
        .find((candidate) => candidate.payloadKind === 'repair-hint');
    const commits = events.filter((event): event is CommitPhasesEvent => event.kind === 'commit-phases');
    const dispatch = commits.find((event) => event.origin === 'repair');
    return { claim: claim!, dispatch: dispatch!, sends: commits.filter((event) => event.origin !== 'repair') };
}

describe('one repair hint claim', () => {
    it('names its hint on the repair dispatch it commits, with the reads and the repair plan that preceded it', async () => {
        const { claim, dispatch } = await measureHintClaim();

        expect(dispatch).toMatchObject({
            commitOutcome: 'committed',
            repairHintEffectId: claim.effectId,
            // The sequence's sent row by its track, then the repair read of its message.
            repairHintReadDurationMs: 2 * READ_MS,
            repairHintPlanDurationMs: REPAIR_PLAN_MS,
            commitDurationMs: WRITE_MS
        });
        // Nothing but the hint's own phases and its dispatch's spent the claim's time.
        expect(claim.durationMs).toBe(
            dispatch.repairHintReadDurationMs! + dispatch.repairHintPlanDurationMs! + dispatch.readDurationMs +
                dispatch.commitDurationMs
        );
    });

    it('appends the hint\'s fields after the dispatch\'s trace, and states none on a dispatch no hint ran', async () => {
        const { dispatch, sends } = await measureHintClaim();

        expect(Object.keys(dispatch).slice(-4)).toEqual([
            'corrId',
            'repairHintEffectId',
            'repairHintReadDurationMs',
            'repairHintPlanDurationMs'
        ]);
        expect(sends.length).toBeGreaterThan(0);
        for (const send of sends) {
            expect(Object.keys(send)).not.toContain('repairHintEffectId');
        }
    });
});
