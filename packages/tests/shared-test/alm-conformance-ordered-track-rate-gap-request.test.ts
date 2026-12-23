import { describe, expect, it } from 'vitest';

import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_OUTBOUND_DIAGNOSTICS_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRuntime
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { newALRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundCommitBundleOutcome,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { writeALOutboundControlAdmissionDiagnostic } from '@shared/alm/outbound/control/write-al-outbound-control-admission-diagnostic.ts';

import { toTestALNackPayload } from '../al-control-test-payloads.ts';
import { toConformanceInput } from './alm-conformance-test-input.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

/** One gap NACK that reached the sender: the sequences it asks for and what the origin made of it. */
interface GapRequest {
    readonly missingRanges: readonly ALSeqRange[];
    readonly admitted: ALOutboundControlAdmissionResult;
}

/** What the sender's page recorded: the gap NACKs, and how the commit of each repair it dispatched ended. */
interface SenderRecord {
    readonly requests: readonly GapRequest[];
    readonly repairs: readonly ALOutboundCommitBundleOutcome[];
    /** The state each burst send's handle came to, in send order; absent: the hop acknowledged both. */
    readonly burstStates?: readonly [ALDeliveryState, ALDeliveryState];
}

const COMMITTED: ALOutboundControlAdmissionResult = { kind: 'committed' };
const ASKED_FOR_1: GapRequest = { missingRanges: [{ from: 1, to: 1 }], admitted: COMMITTED };

function toGapRequest(from: number, to: number): GapRequest {
    return { missingRanges: [{ from, to }], admitted: COMMITTED };
}

function requireScenario(carrier: AlmConformanceCarrier) {
    const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
        .find((candidate) => candidate.scenarioKey === 'ordered-track-rate');
    if (scenario === undefined) {
        throw new Error(`The ordered-track-rate cell must be generated over ${carrier}.`);
    }
    return scenario;
}

/** The recipe's commands from `firstName` up to its closing counters read, by the names the cell gives them. */
function toClaims(recipe: RallarBlackBoxTestRecipe, firstName: string): readonly RallarBlackBoxTestCommand[] {
    const first = recipe.commands.findIndex((command) => command.commandId === `${recipe.recipeId}-${firstName}`);
    if (first === -1) {
        throw new Error(`${recipe.recipeId} must state ${firstName}.`);
    }
    return recipe.commands.slice(first).filter((command) => command.kind !== 'storage.counters' && command.kind !== 'close');
}

/** Every event is recorded before the run, so no wait and no count needs its window. */
function toRecordedReads(commands: readonly RallarBlackBoxTestCommand[]): readonly RallarBlackBoxTestCommand[] {
    return commands.map((command): RallarBlackBoxTestCommand => {
        switch (command.kind) {
            case 'wait':
                return { ...command, timeoutMs: 0 };
            case 'messages.received':
                return { ...command, windowMs: 1 };
            case 'loop':
                return { ...command, commands: toRecordedReads(command.commands) };
            case 'parallel':
                return {
                    ...command,
                    groups: command.groups.map((group) => ({ ...group, commands: toRecordedReads(group.commands) }))
                };
            default:
                return command;
        }
    });
}

/** The first command that fails ends the recipe, so its id names the claim that refused the record; `null`, all held. */
async function runClaims(
    recipe: RallarBlackBoxTestRecipe,
    claims: readonly RallarBlackBoxTestCommand[],
    runtime: RallarBlackBoxTestRuntime,
    writeRecord: () => void
): Promise<string | null> {
    const commands = toRecordedReads(claims);
    writeAlmCellStartEvents(runtime, commands);
    writeRecord();
    const run = await runtime.run({ kind: 'recipe.run', commandId: 'claims', recipe: { ...recipe, commands } });
    if (run.ok) {
        return null;
    }
    const failed = commands.find((command) =>
        runtime.state().events.some((event) =>
            event.commandId === command.commandId && event.topic === 'rallar.bb.command.result' &&
            event.severity === 'error'
        )
    );
    return failed?.commandId?.replace(`${recipe.recipeId}-`, '') ?? run.error?.message ?? 'failed';
}

/** The event the origin's own writer states for a gap NACK about the cell's track. */
function toGapRequestEvent(carrier: AlmConformanceCarrier, request: GapRequest): ALOutboundRuntimeDiagnosticsEvent {
    const orderingKey = `alm-${carrier}-ordered-track-rate:sender-session:0`;
    const { id } = newALUnicastMessage({
        createdAtEpochMs: 1,
        senderId: 'hop',
        route: newALRoute('control', 'room-1', 'nack'),
        toPeerId: 'sender-session',
        typeId: 'control',
        resource: {}
    });
    const control = newALNackControlMessage(
        id,
        toTestALNackPayload({
            msgId: 'sent-later',
            fromPeerId: 'hop',
            toPeerId: 'sender-session',
            reason: 'gap',
            orderingKey,
            expectedSeq: 1,
            missingRanges: request.missingRanges
        })
    );
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    writeALOutboundControlAdmissionDiagnostic((event) => events.push(event), {
        control,
        parsed: parseALControlMessage(control)!,
        admitted: request.admitted,
        pass: { kind: 'arrival', arrivedAtMs: 1 },
        startedAtMs: 1,
        settledAtMs: 2
    });
    return events[0]!;
}

function toBurstState({ burstStates }: SenderRecord, handleId: string): ALDeliveryState {
    const index = Number(/(\d+)$/.exec(handleId)?.[1]);
    if (index !== 1 && index !== 2) {
        throw new Error(`Only the two admitted burst sends may be observed, not ${handleId}.`);
    }
    return burstStates?.[index === 1 ? 0 : 1] ?? 'acknowledged';
}

async function runSender(carrier: AlmConformanceCarrier, record: SenderRecord): Promise<string | null> {
    const recipe = requireScenario(carrier).sender;
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command) =>
            command.kind === 'messages.observe'
                ? { status: 'ok', value: { handleId: command.handleId, state: toBurstState(record, command.handleId) } }
                : undefined
    });
    return await runClaims(recipe, toClaims(recipe, 'no-gap-request-past-the-sent'), runtime, () => {
        const repairs = record.repairs.map((commitOutcome) => ({
            kind: 'commit-phases',
            lane: 'durable',
            senderId: 'sender-session',
            msgId: 'sent-1',
            typeId: `alm.conformance.${carrier}.ordered-track-rate`,
            origin: 'repair',
            commitOutcome
        }));
        for (const data of [...record.requests.map((request) => toGapRequestEvent(carrier, request)), ...repairs]) {
            runtime.recordEvent({ kind: 'diagnostic', topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC, payload: { data: { ...data } } });
        }
    });
}

/** The receiver's claims on a page that was handed copies carrying these sequences, in this order. */
async function runReceiver(carrier: AlmConformanceCarrier, seqs: readonly number[]): Promise<string | null> {
    const recipe = requireScenario(carrier).receiver;
    const typeId = `alm.conformance.${carrier}.ordered-track-rate`;
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined });
    return await runClaims(recipe, toClaims(recipe, 'received-3'), runtime, () => {
        seqs.forEach((seq, index) =>
            runtime.recordEvent({
                kind: 'message',
                topic: 'rallar.browser.ws.message',
                payload: {
                    data: {
                        msgId: `msg-${seq}`,
                        typeId,
                        transport: 'ws',
                        seq,
                        traceId: `trace-${index}`,
                        corrId: `msg-${seq}`
                    }
                }
            })
        );
    });
}

describe.each(ALM_CONFORMANCE_CARRIERS)('the ordered-track-rate cell over %s: a gap request', (carrier) => {
    it('passes a sender that no hop asked for anything', async () => {
        expect(await runSender(carrier, { requests: [], repairs: [] })).toBeNull();
    });

    it.each([
        ['the first of the two burst sends', [ASKED_FOR_1]],
        ['both burst sends', [toGapRequest(1, 2)]],
        ['the first burst send twice', [ASKED_FOR_1, ASKED_FOR_1]]
    ])('passes a sender asked for %s that answered, and the receiver that got 1, 2 and 3', async (_, requests) => {
        expect(await runSender(carrier, { requests, repairs: ['committed'] })).toBeNull();
        expect(await runReceiver(carrier, [1, 2, 3])).toBeNull();
    });

    it.each(
        [
            ['the original 1 arrived first and its ACK ended the message', ['not-attempted']],
            ['one repair was committed and one was not needed', ['committed', 'not-attempted']],
            ['both messages were asked for and both originals arrived first', ['not-attempted', 'not-attempted']]
        ] satisfies readonly (readonly [string, SenderRecord['repairs']])[]
    )('passes a sender whose answer was no new copy, and the receiver that got 1, 2 and 3: %s', async (_, repairs) => {
        expect(await runSender(carrier, { requests: [ASKED_FOR_1], repairs })).toBeNull();
        expect(await runReceiver(carrier, [1, 2, 3])).toBeNull();
    });

    it.each([
        ['the sequence after the last sent', [toGapRequest(4, 4)]],
        ['the last sequence, which no later send reveals missing', [toGapRequest(3, 3)]],
        ['a sent sequence and an unsent one in one range', [toGapRequest(1, 4)]],
        ['a sent sequence and an unsent one in two ranges', [{ ...ASKED_FOR_1, missingRanges: [{ from: 1, to: 1 }, { from: 4, to: 4 }] }]],
        ['a sent sequence, and an unsent one in a second request', [ASKED_FOR_1, toGapRequest(4, 4)]]
    ])('fails a request past the sent messages, though the sender answered: %s', async (_, requests) => {
        expect(await runSender(carrier, { requests, repairs: ['committed'] })).toBe('no-gap-request-past-the-sent');
    });

    it('fails a request below the first message, though the sender answered', async () => {
        expect(await runSender(carrier, { requests: [toGapRequest(0, 1)], repairs: ['committed'] }))
            .toBe('no-gap-request-below-the-first');
    });

    it.each(
        [
            ['no repair', { requests: [ASKED_FOR_1], repairs: [] }],
            ['a skipped repair of a first message that expired unconfirmed', {
                requests: [ASKED_FOR_1],
                repairs: ['not-attempted'],
                burstStates: ['expired', 'acknowledged']
            }],
            ['a skipped repair of a second message that failed unconfirmed', {
                requests: [toGapRequest(1, 2)],
                repairs: ['not-attempted'],
                burstStates: ['acknowledged', 'failed']
            }],
            ['the request rejected, beside a timer\'s repair', {
                requests: [{ ...ASKED_FOR_1, admitted: { kind: 'rejected', reason: 'refused' } }],
                repairs: ['committed']
            }]
        ] satisfies readonly (readonly [string, SenderRecord])[]
    )('fails an unanswered request: %s', async (_, record) => {
        expect(await runSender(carrier, record)).toBe('assert-one-gap-request-outcome');
    });

    it.each([
        ['the last message', [1, 2, 3, 3]],
        ['the message asked for', [1, 2, 3, 1]]
    ])('fails a duplicate of %s, all three having arrived in order', async (_, seqs) => {
        expect(await runReceiver(carrier, seqs)).toBe('received-4');
    });

    it.each([
        ['2 before 1', [2, 1, 3], 'assert-arrival-1-seq'],
        ['3 before 2', [1, 3, 2], 'assert-arrival-2-seq'],
        ['a sequence skipped by the refused send', [1, 2, 4], 'assert-arrival-3-seq']
    ])('fails a wrong order by the sequences: %s', async (_, seqs, claim) => {
        expect(await runReceiver(carrier, seqs)).toBe(claim);
    });

    it('fails at the receiver a message asked for that never arrived, though the sender\'s hop confirmed it', async () => {
        expect(await runSender(carrier, { requests: [ASKED_FOR_1], repairs: ['not-attempted'] })).toBeNull();
        expect(await runReceiver(carrier, [2, 3])).toBe('received-3');
    });
});
