import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained
} from '../../outbound-runtime-test-fixture.ts';

/** One more message than a hint's page repairs, so a request for all of them but the last leaves a follow-up hint. */
const TRACK_LENGTH = 35;

const SEND = 'send-prepared';
const HINT = 'repair-hint';

/** Polls real turns until the predicate holds. */
async function waitFor(predicate: () => boolean): Promise<void> {
    for (let tries = 0; !predicate() && tries < 500; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(predicate()).toBe(true);
}

/** The carrier's sends a test holds by label, each released by the test once what arrives during it has arrived. */
function createHeldLabels(labels: readonly string[]): {
    hold: (label: string) => Promise<void>;
    isHeld: (label: string) => boolean;
    release: (label: string) => void;
} {
    const held = new Map<string, () => void>();
    return {
        hold: async (label) => {
            if (labels.includes(label)) {
                const released = Promise.withResolvers<void>();
                held.set(label, released.resolve);
                await released.promise;
            }
        },
        isHeld: (label) => held.has(label),
        release: (label) => held.get(label)!()
    };
}

function toGapNack(track: readonly ALMessage[], target: ALMessage, gap: ALSeqRange, gapRequestNumber: number): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `control-gap-${gapRequestNumber}`, ts: 1, senderId: 'peer-1', traceId: 'trace-selected-hint' },
        toTestALNackPayload({
            msgId: target.id.msgId,
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(track[0]!)!,
            expectedSeq: gap.from,
            missingRanges: [gap],
            gapRequestNumber
        })
    );
}

/** The label a send is held by: a page's first repair send and the follow-up hint's one send have their own. */
function toHeldLabel(repairSendNumber: number, label: string): string {
    if (repairSendNumber === 1) {
        return 'first-repair';
    }
    // The page's sends are the first `TRACK_LENGTH - 3`; the follow-up hint's one send is the next.
    return repairSendNumber === TRACK_LENGTH - 2 ? 'followup-repair' : label;
}

/**
 * A request for more messages than a page leaves a follow-up hint that no control names, so the next batch selects it
 * between two unrelated sends. Two more requests arrive during that batch's first send: one is named, one held.
 * Answers the payload kinds each durable batch claimed once the first request arrived, in run order.
 */
async function measureSelectedHintBatch(): Promise<readonly (readonly string[])[]> {
    let measuring = false;
    // A control's admission waits in the batch's turn: counted as it is offered one.
    let offeredTurns = 0;
    const runInTurn = ALWorkLoop.prototype.runInTurn;
    vi.spyOn(ALWorkLoop.prototype, 'runInTurn').mockImplementation(function<T> (this: ALWorkLoop, task: () => Promise<T>) {
        offeredTurns += 1;
        return runInTurn.call(this, task) as Promise<T>;
    });
    const batches: (readonly string[])[] = [];
    const held = createHeldLabels(['gate', 'unrelated-0', 'first-repair', 'followup-repair']);
    let repairSends = 0;
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 4 }
        }),
        planRepairMessage: async (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'repair', label: msg.route.resourceId }]
        }),
        diagnostics: (event) => {
            if (measuring && event.kind === 'effect-drain' && event.lane === 'durable' && event.claims.length > 0) {
                batches.push(event.claims.map((claim) => claim.payloadKind));
            }
        },
        sendPreparedMessage: async (prepared) => {
            if (measuring) {
                repairSends += prepared.kind === 'repair' ? 1 : 0;
                await held.hold(toHeldLabel(prepared.kind === 'repair' ? repairSends : 0, prepared.label!));
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const track = Array.from({ length: TRACK_LENGTH }, (_, index): ALMessage => ({
        ...createOutboundMessage(`selected-hint-seq-${index + 1}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq: index + 1 }
    }));
    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    measuring = true;
    const admit = async (label: string) => {
        expect((await runtime.enqueueIfAbsent(createOutboundMessage(label, { ttlMs: 600_000 }))).verdict)
            .toMatchObject({ kind: 'admitted' });
    };

    // The gate's batch: unrelated-0 and the first request arrive while its only claim runs, so both wait for the next.
    await admit('gate');
    await waitFor(() => held.isHeld('gate'));
    await admit('unrelated-0');
    const admissions: Promise<ALOutboundControlAdmissionResult>[] = [
        runtime.acceptControlMessage(toGapNack(track, track.at(-1)!, { from: 2, to: TRACK_LENGTH - 1 }, 1), 'peer')
    ];
    held.release('gate');
    // The next batch selects unrelated-0 and the first request's hint, whose run commits a page of sends and its
    // follow-up hint; the batches after select those sends, and unrelated-1 and -2 commit during the first.
    await waitFor(() => held.isHeld('unrelated-0'));
    held.release('unrelated-0');
    await waitFor(() => held.isHeld('first-repair'));
    for (const label of ['unrelated-1', 'unrelated-2']) {
        await admit(label);
    }
    held.release('first-repair');

    // The batch after the page selects the follow-up hint, unrelated-1 and unrelated-2; two requests arrive during its
    // send.
    await waitFor(() => held.isHeld('followup-repair'));
    const turnsBeforeRequests = offeredTurns;
    admissions.push(
        ...[2, 3].map((gapRequestNumber) => runtime.acceptControlMessage(toGapNack(track, track[2]!, { from: 2, to: 2 }, gapRequestNumber), 'peer'))
    );
    await vi.waitFor(() => expect(offeredTurns - turnsBeforeRequests).toBe(2));
    held.release('followup-repair');
    expect(await Promise.all(admissions)).toEqual([{ kind: 'committed' }, { kind: 'committed' }, { kind: 'committed' }]);
    await waitForOutboundWorkDrained(stores);
    await runtime.dispose();
    return batches;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('a hint its batch selected, which a held hint waits behind (D1125 bound)', () => {
    it('keeps its own place for its sends: the held hint is named as the next selected claim begins', async () => {
        const batches = await measureSelectedHintBatch();

        expect(batches).toEqual([
            // The gate alone: nothing past its batch's selection.
            [SEND],
            // unrelated-0, then the first request's hint, the batch's last ordinary claim: its run names none of the
            // page of sends it committed.
            [SEND, HINT],
            // That page, in two selections of a page each; the follow-up hint and unrelated-1 and -2 commit behind it.
            Array.from({ length: (TRACK_LENGTH - 3) / 2 }, () => SEND),
            Array.from({ length: (TRACK_LENGTH - 3) / 2 }, () => SEND),
            [
                // The follow-up hint the batch selected, then its send in its place; both requests arrive during it.
                HINT,
                SEND,
                // unrelated-1 begins and names the held hint, which runs with its send before unrelated-2.
                SEND,
                HINT,
                SEND,
                // unrelated-2 is the batch's last claim: it opens no place.
                SEND
            ],
            // The other request's hint, held back, is the next batch's last ordinary claim, so its send is the one after.
            [HINT],
            [SEND]
        ]);
    });
});
