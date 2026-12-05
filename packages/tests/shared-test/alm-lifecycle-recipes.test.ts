import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import { describe, expect, it } from 'vitest';
import type { RallarBlackBoxTestRuntimeEventInput } from '../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import type { RallarBlackBoxTestMessagesObserveResultValue } from '@shared-test/rallar-bb-test/alm/rallar-black-box-alm-result-values.ts';
import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

describe('ALM lifecycle recipe evidence', () => {
    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'distinguishes actual replacement, old revision and another carrier over %s',
        async (carrier) => {
            const scenario = createAlmConformanceRecipes({
                group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                carrier,
                typeId: 'probe',
                senderConnection: 'sender',
                receiverConnection: 'receiver',
                deadlineMs: 18_000,
                laneFamilies: ['two-agent'],
                principalIdsByRole: {}
            }).find((candidate) => candidate.scenarioId === 'delivery-lifecycle');
            expect(scenario).toBeDefined();
            const replaceable = scenario!.sender.commands
                .filter(isRallarBlackBoxTestMessagesSendCommand)
                .filter((command) =>
                    command.payload !== null && typeof command.payload === 'object' &&
                    !Array.isArray(command.payload) && 'specimen' in command.payload && command.payload.specimen === 'supersedence'
                );
            expect(replaceable).toHaveLength(2);
            // The key is the cell's type id and the cell's name for the key, so no other cell or carrier on a shared
            // connect supersedes these specimens.
            const replaceableSend = {
                ack: 'receiver',
                seq: undefined,
                orderingKey: undefined,
                supersedenceKey: `probe.${carrier}.delivery-lifecycle.supersedence`
            };
            expect(replaceable.map(({ ack, seq, orderingKey, supersedenceKey }) => ({ ack, seq, orderingKey, supersedenceKey })))
                .toEqual([replaceableSend, replaceableSend]);
            expect(
                scenario!.sender.commands.filter(isRallarBlackBoxTestMessagesSendCommand)
                    .filter((command) => !replaceable.includes(command))
                    .map((command) => command.supersedenceKey)
            ).toEqual([undefined, undefined]);
            expectReplacementSubmittedAfterRelease(scenario!.sender.commands);
            expectNoSingleAcknowledgedObserve(scenario!.sender.commands);
            expectReceiptsAfterSupersedeRelease(scenario!.sender.commands);
            const replacement = scenario!.receiver.commands.find((command) => command.commandId?.endsWith('receive-replacement'));
            const old = scenario!.receiver.commands.find((command) => command.commandId?.endsWith('absent-old'));
            expect(replacement?.kind).toBe('wait');
            expect(old?.kind).toBe('wait');
            expect(old?.timeoutMs).toBe(17_000);
            await expectPayloadWaitRejects(replacement!, [
                { marker: 'delivery-lifecycle', specimen: 'supersedence', carrier, revision: 'old' },
                { marker: 'delivery-lifecycle', specimen: 'supersedence', carrier: 'another-carrier', revision: 'replacement' }
            ]);
            await expectReplacementPair(replacement!, old!, carrier);
        }
    );

    // Task 4 lane diagnosis: the sender's runner settles every command of a memory lane in microtasks, so the
    // receiver's ACK task never runs before a point-in-time `receipts-1` read. The read waits on the sender's
    // own committed ACK admission instead; over ws, on its committed `complete` receipt (R-S3a-9).
    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'reads the submission receipts over %s only after the sender committed the acknowledgement that completes them',
        (carrier) => {
            const commands = createAlmConformanceRecipes({
                group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                carrier,
                typeId: 'probe',
                senderConnection: 'sender',
                receiverConnection: 'receiver',
                deadlineMs: 18_000,
                laneFamilies: ['two-agent'],
                principalIdsByRole: {}
            }).find((candidate) => candidate.scenarioId === 'delivery-lifecycle')!.sender.commands;
            const receiptsIndex = commands.findIndex((command) => command.commandId?.endsWith('receipts-1'));
            const ackAdmitted = commands.filter((command) => command.commandId?.endsWith('ack-admitted-1'));

            const sendId = commands.find((command) => command.commandId?.endsWith('send-1'))!.commandId!;
            if (carrier === 'ws') {
                // R-S3a-9: over ws the server's complete receipt is the local event; its admitted one precedes it.
                expect(ackAdmitted).toEqual([]);
                expect(commands[receiptsIndex - 1]).toMatchObject({
                    kind: 'wait',
                    commandId: expect.stringMatching(/receipt-complete-1$/),
                    match: {
                        kind: 'diagnostic',
                        contains:
                            `"typeId":"al.control.receipt.v1","targetMsgId":"{resultCache.${sendId}.value.msgId}","outcome":"committed","reason":"none","phase":"complete"`
                    }
                });
                return;
            }
            expect(commands[receiptsIndex - 1]).toMatchObject({
                kind: 'wait',
                commandId: expect.stringMatching(/ack-admitted-1$/),
                match: {
                    kind: 'diagnostic',
                    contains: `"typeId":"al.control.ack.v3","targetMsgId":"{resultCache.${sendId}.value.msgId}","outcome":"committed"`
                }
            });
            expect(ackAdmitted).toHaveLength(1);
        }
    );

    it('reads the ws submission specimen acknowledged, with the receiver its one confirmed recipient', async () => {
        const sender = createAlmConformanceRecipes({
            group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            carrier: 'ws',
            typeId: 'probe',
            senderConnection: 'sender',
            receiverConnection: 'receiver',
            deadlineMs: 18_000,
            laneFamilies: ['two-agent'],
            principalIdsByRole: {}
        }).find((candidate) => candidate.scenarioId === 'delivery-lifecycle')!.sender.commands;
        const acknowledged: RallarBlackBoxTestMessagesObserveResultValue = {
            handleId: 'send-1',
            state: 'acknowledged',
            submitted: true,
            enqueued: true,
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            receiptMode: 'receiver',
            expectedRecipientPeerIds: ['receiver'],
            confirmedRecipientPeerIds: ['receiver'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            attempts: 1,
            attemptOutcomes: [],
            attemptCarriers: [],
            attemptRefusalReasons: [],
            relayRejection: undefined,
            carrierFallback: undefined,
            durabilityDowngrade: undefined,
            failure: undefined,
            reason: undefined
        };
        const confirmsOne = await runSubmissionReceipts(sender, acknowledged);
        expect(confirmsOne.filter((result) => !result.ok).map((result) => result.commandId)).toEqual([]);
        const confirmsNobody = await runSubmissionReceipts(sender, { ...acknowledged, confirmedRecipientPeerIds: [] });
        expect(confirmsNobody.filter((result) => !result.ok).map((result) => result.commandId))
            .toEqual(['alm-ws-delivery-lifecycle-sender-assert-confirmed-1']);
    });

    it('rejects a terminal failure instead of calling it expiry', async () => {
        const scenario = createAlmConformanceRecipes({
            group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            carrier: 'ws',
            typeId: 'probe',
            senderConnection: 'sender',
            receiverConnection: 'receiver',
            deadlineMs: 18_000,
            laneFamilies: ['two-agent'],
            principalIdsByRole: {}
        }).find((candidate) => candidate.scenarioId === 'deadline-expiry')!;
        const observe = scenario.sender.commands.find((command) => command.commandId?.endsWith('observe-expired-1'));
        const assertion = scenario.sender.commands.find((command) => command.commandId?.endsWith('assert-expired-1'));
        expect(observe).toBeDefined();
        expect(assertion).toBeDefined();
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            commandExecutor: async (command) =>
                command.kind === 'messages.observe'
                    ? { status: 'ok', value: { state: 'failed' } }
                    : undefined
        });
        await runtime.execute(observe!);
        expect((await runtime.execute(assertion!)).ok).toBe(false);
    });
});

/** Every submission-specimen observation, receipt read and cancellation reads back the same handle evidence. */
async function runSubmissionReceipts(
    commands: readonly RallarBlackBoxTestCommand[],
    evidence: RallarBlackBoxTestMessagesObserveResultValue
) {
    const submission = commands.filter((command) =>
        command.kind === 'assert'
            ? /-(assert-submitted-state|assert-submitted|assert-confirmed|assert-unconfirmed|assert-submitted-after-cancel|assert-state-after-cancel)-1$/
                .test(command.commandId!)
            : /-(observe-transport-accepted|receipts|cancel)-1$/.test(command.commandId!)
    );
    expect(submission).toHaveLength(9);
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandExecutor: async (command) => command.kind === 'assert' ? undefined : { status: 'ok', value: evidence }
    });
    const results = [];
    for (const command of submission) {
        results.push(await runtime.execute(command));
    }
    return results;
}

function expectReplacementSubmittedAfterRelease(
    commands: readonly RallarBlackBoxTestCommand[]
): void {
    const releaseIndex = commands.findLastIndex((command) => command.commandId?.includes('supersede-release-'));
    const submittedIndex = commands.findIndex((command) => command.commandId?.endsWith('observe-transport-accepted-4'));
    expect(commands[submittedIndex]?.kind).toBe('messages.observe');
    expect(submittedIndex).toBeGreaterThan(releaseIndex);
}

/** D28: the sender no longer polls a single-state `acknowledged` wait after the send. */
function expectNoSingleAcknowledgedObserve(commands: readonly RallarBlackBoxTestCommand[]): void {
    const observes = commands.filter((command) => command.kind === 'messages.observe');
    expect(observes.some((command) => command.state.length === 1 && command.state[0] === 'acknowledged')).toBe(false);
}

function expectReceiptsAfterSupersedeRelease(commands: readonly RallarBlackBoxTestCommand[]): void {
    const releaseIndex = commands.findLastIndex((command) => command.commandId?.includes('supersede-release-'));
    const receiptsIndex = commands.findIndex((command) => command.commandId?.endsWith('receipts-1'));
    expect(commands[receiptsIndex]?.kind).toBe('messages.receipts');
    expect(receiptsIndex).toBeGreaterThan(releaseIndex);
}

async function expectPayloadWaitRejects(
    command: RallarBlackBoxTestCommand,
    specimens: readonly Record<string, string>[]
): Promise<void> {
    for (const specimen of specimens) {
        const runtime = createDefaultRallarBlackBoxTestRuntime({ sleep: async () => {} });
        writeAlmCellStartEvents(runtime, [command]);
        runtime.recordEvent({
            kind: 'message',
            topic: 'typed',
            connection: 'receiver',
            payload: { data: { msgId: 'wrong', payload: specimen } }
        });
        expect((await runtime.execute({ ...command, timeoutMs: 1 })).ok).toBe(false);
    }
}

async function expectReplacementPair(
    replacement: RallarBlackBoxTestCommand,
    old: RallarBlackBoxTestCommand,
    carrier: AlmConformanceCarrier
): Promise<void> {
    const runtime = createDefaultRallarBlackBoxTestRuntime({ sleep: async () => {} });
    writeAlmCellStartEvents(runtime, [replacement]);
    runtime.recordEvent(toLifecycleEvent('actual-replacement', { marker: 'delivery-lifecycle', specimen: 'supersedence', carrier, revision: 'replacement' }));
    expect((await runtime.execute(replacement)).value).toMatchObject({ event: { payload: { data: { msgId: 'actual-replacement' } } } });
    runtime.recordEvent(toLifecycleEvent('escaped-old', { marker: 'delivery-lifecycle', specimen: 'supersedence', carrier, revision: 'old' }));
    expect((await runtime.execute(old)).error?.code).toBe('RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED');
}

function toLifecycleEvent(msgId: string, payload: Record<string, string>): RallarBlackBoxTestRuntimeEventInput {
    return {
        kind: 'message' as const,
        topic: 'typed',
        connection: 'receiver',
        payload: { data: { msgId, payload } }
    };
}
