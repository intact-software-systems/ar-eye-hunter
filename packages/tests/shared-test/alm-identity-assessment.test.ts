import {
    describe,
    expect,
    it
} from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AlmCellBarrieredSettle } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toAlmReloadCheckpoints } from '@shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import {
    assessAlmConformanceIdentity,
    hasAlmIdentityEvidence,
    type AlmConformanceIdentityInput,
    type AlmConformanceIdentityParticipant
} from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { readAlmReceiptRolesEntries } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-receipt-role-identity.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestMessagesReceivedCommand,
    RallarBlackBoxTestParallelCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { isSameJsonValue } from '@shared-test/rallar-bb-test/wait/wait-event-match.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { createAlmConformance2AgentEntry } from '../../../apps/rallar-black-box/src/hetzner/hetzner-alm-manifest-entries.ts';

import { CONFORMANCE_BARRIERED_SETTLE, toConformanceInput } from './alm-conformance-test-input.ts';

// These are external evidence transcripts for the pure assessor, not native delivery or persistence proof.
describe('ALM recipe identity assessment', () => {
    it('joins lifecycle sender IDs and exact receiver envelopes', () => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('lifecycle').input())).toEqual([]);
    });

    it('accepts generated rtc lifecycle evidence with a filled submission receipts result', () => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('lifecycle', 'rtc').input())).toEqual([]);
    });

    it('rejects the same rtc evidence when the submission receipts confirm no hop', () => {
        const transcript = new IdentityTranscript('lifecycle', 'rtc');
        const sender = transcript.sender;
        const send = sender.command('messages.send');
        const receipts = sender.command('messages.receipts');
        sender.replaceResult({
            ...sender.result(receipts),
            value: { handleId: receipts.handleId, confirmedHopPeerIds: [], unconfirmedHopPeerIds: [] }
        });
        const issues = assessAlmConformanceIdentity(transcript.input());
        expect(issues).not.toEqual([]);
        expect(issues.some((issue) => issue.startsWith(`${send.commandId}:`))).toBe(true);
    });

    it.each(
        [
            ['nobody', []],
            ['another peer', ['sender-session']],
            ['another peer beside the receiver', ['receiver-session', 'sender-session']]
        ] as const
    )('rejects ws submission receipts that confirm %s instead of the receiver', (_label, confirmed) => {
        const transcript = new IdentityTranscript('lifecycle', 'ws');
        const sender = transcript.sender;
        const send = sender.command('messages.send');
        const receipts = sender.command('messages.receipts');
        sender.replaceResult({
            ...sender.result(receipts),
            value: { handleId: receipts.handleId, confirmedRecipientPeerIds: [...confirmed], unconfirmedRecipientPeerIds: [] }
        });
        const issues = assessAlmConformanceIdentity(transcript.input());
        expect(issues.some((issue) => issue.startsWith(`${send.commandId}:`))).toBe(true);
    });

    it('rejects ws submission receipts that still wait for a peer', () => {
        const transcript = new IdentityTranscript('lifecycle', 'ws');
        const sender = transcript.sender;
        const receipts = sender.command('messages.receipts');
        sender.replaceResult({
            ...sender.result(receipts),
            value: {
                handleId: receipts.handleId,
                confirmedRecipientPeerIds: ['receiver-session'],
                unconfirmedRecipientPeerIds: ['late']
            }
        });
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(['wrong-id', 'wrong-transport', 'failed-child', 'missing-child', 'duplicate-child', 'compacted', 'wrong-agent', 'wrong-run'] as const)(
        'rejects lifecycle %s behind a successful outer envelope',
        (defect) => {
            const transcript = new IdentityTranscript('lifecycle');
            const receiver = transcript.receiver;
            const result = receiver.results.find((entry) => entry.kind === 'wait')!;
            if (defect === 'wrong-id') {
                recordAt(result.value, 'event', 'payload', 'data').msgId = 'unrelated';
            }
            if (defect === 'wrong-transport') {
                recordAt(result.value, 'event', 'payload', 'data').transport = 'rtc';
            }
            if (defect === 'failed-child') {
                receiver.replaceResult({ ...result, ok: false, status: 'failed' });
            }
            if (defect === 'missing-child') {
                receiver.results.splice(receiver.results.indexOf(result), 1);
            }
            if (defect === 'duplicate-child') {
                receiver.results.push(result);
            }
            const input = transcript.input();
            const participant = input.participants[1];
            const envelope = participant.result!;
            const modified = {
                ...participant,
                result: {
                    ...envelope,
                    ...(defect === 'wrong-agent' ? { agentId: 'other' } : {}),
                    ...(defect === 'wrong-run' ? { runId: 'other' } : {}),
                    result: defect === 'compacted'
                        ? { ...envelope.result!, value: { recipeId: receiver.recipe.recipeId, resultsOmitted: true } }
                        : envelope.result
                }
            };
            expect(assessAlmConformanceIdentity({ ...input, participants: [input.participants[0], modified] })).not.toEqual([]);
        }
    );

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)('accepts complete generated %s reload evidence', (carrier) => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('reload', carrier).input())).toEqual([]);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)('a barriered %s reload cell passes its identity assessment', (carrier) => {
        const transcript = new IdentityTranscript('reload', carrier, CONFORMANCE_BARRIERED_SETTLE);

        // The receiver owns the room, so its settle carries the formation poll, a loop.
        expect(transcript.receiver.commands.some((command) => command.kind === 'loop')).toBe(true);
        expect(transcript.sender.commands.some((command) => command.kind === 'barrier')).toBe(true);
        expect(assessAlmConformanceIdentity(transcript.input())).toEqual([]);
    });

    it('a loop in a reload receiver\'s authored commands is still refused', () => {
        const transcript = new IdentityTranscript('reload', 'rtc', CONFORMANCE_BARRIERED_SETTLE);
        const receiver = transcript.receiver;
        const armedAt = receiver.commands.findIndex((command) => command.kind === 'barrier' && command.barrierId.endsWith('-armed'));
        const loop: RallarBlackBoxTestCommand = { kind: 'loop', commandId: 'receiver-authored-loop', count: 1, timeoutMs: 1_000, commands: [] };
        receiver.commands.splice(armedAt + 1, 0, loop);
        receiver.results.splice(armedAt + 1, 0, transcriptResult(loop.commandId!, 'loop', {}));

        expect(assessAlmConformanceIdentity(transcript.input()))
            .toEqual(['ALM reload requires matching, complete authored checkpoints and original sends.']);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'every barriered %s cell assesses its identity as the same cell without a settle does',
        (carrier) => {
            const toInputs = (cellSettle: AlmCellBarrieredSettle | undefined) =>
                createAlmConformanceRecipes({ ...toConformanceInput(carrier), ...(cellSettle === undefined ? {} : { cellSettle }) })
                    .filter((scenario) => hasAlmIdentityEvidence(scenario.sender))
                    .map((scenario) => [scenario.scenarioKey, toScenarioIdentityInput(scenario)] as const);
            const plain = toInputs(undefined);
            const barriered = toInputs(CONFORMANCE_BARRIERED_SETTLE);

            expect(barriered.map(([key]) => key)).toEqual(plain.map(([key]) => key));
            expect(plain.length).toBeGreaterThan(0);
            // The plain transcript must assess clean, or the comparison would pass where both fail alike.
            expect(Object.fromEntries(plain.map(([key, input]) => [key, assessAlmConformanceIdentity(input)])))
                .toEqual(Object.fromEntries(plain.map(([key]) => [key, []])));
            for (const [index, [key, input]] of barriered.entries()) {
                expect(assessAlmConformanceIdentity(input), key).toEqual(assessAlmConformanceIdentity(plain[index]![1]));
            }
        }
    );

    it('rejects unchanged sender document in the actual combined recipe even when lifecycle joins pass', () => {
        const transcript = new IdentityTranscript('combined');
        const reconnect = transcript.sender.commands.find((command) => command.kind === 'rtc.connect' && command.rallar?.restoreSession === true)!;
        recordAt(transcript.sender.result(reconnect).value, 'document').timeOrigin = 100;
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('accepts all three reload checkpoints and existing lifecycle evidence in the actual combined recipe', () => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('combined').input())).toEqual([]);
    });

    it('rejects a combined recipe whose paced loop repeats a reload\'s original send', () => {
        const transcript = new IdentityTranscript('combined');
        const original = transcript.sender.commands.find((command) =>
            command.kind === 'messages.send' && command.commandId?.includes('-delivery-reload-') === true
        )!;
        const loop = transcript.sender.command('loop');
        transcript.sender.replaceCommand({ ...loop, commands: [{ ...original, commandId: `${loop.commandId}-original` }] });

        expect(assessAlmConformanceIdentity(transcript.input())).toEqual(expect.arrayContaining([
            expect.stringContaining('reload must preserve native holds, one original send')
        ]));
    });

    it('accepts canonical zero write baseline, queued retained work, and reset counters in the new document', () => {
        const transcript = new IdentityTranscript('reload');
        const sender = transcript.sender;
        recordAt(sender.result(sender.command('storage.counters')).value).byKind = {};
        recordAt(sender.result(sender.command('messages.observe')).value).state = 'queued';
        const recovered = sender.command('storage.counters', 2);
        sender.replaceResult({ ...sender.result(recovered), value: { total: 0, byOwner: { 'al-admission': 0, 'al-work': 0 }, byKind: {} } });
        expect(assessAlmConformanceIdentity(transcript.input())).toEqual([]);
    });

    it.each(['origin', 'clientId', 'sessionId', 'missing-document', 'zero-time', 'nonfinite-time'] as const)(
        'rejects sender reconnect %s',
        (defect) => {
            const transcript = new IdentityTranscript('reload');
            const reconnect = recordAt(transcript.sender.result(transcript.sender.command('rtc.connect', 1)).value);
            if (defect === 'origin') {
                recordAt(reconnect, 'document').origin = 'https://elsewhere.test';
            }
            if (defect === 'clientId' || defect === 'sessionId') {
                reconnect[defect] = 'different';
            }
            if (defect === 'missing-document') {
                delete reconnect.document;
            }
            if (defect === 'zero-time') {
                recordAt(reconnect, 'document').timeOrigin = 0;
            }
            if (defect === 'nonfinite-time') {
                recordAt(reconnect, 'document').timeOrigin = Number.POSITIVE_INFINITY;
            }
            expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
        }
    );

    it.each(['origin', 'timeOrigin'] as const)('rejects changed receiver %s', (field) => {
        const transcript = new IdentityTranscript('reload');
        recordAt(transcript.receiver.result(transcript.receiver.command('health', 1)).value, 'rallar', 'document')[field] = field === 'origin'
            ? 'https://other.test'
            : 200;
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(['msgId', 'typeId', 'payload', 'transport'] as const)('rejects wrong recovered original %s', (field) => {
        const transcript = new IdentityTranscript('reload');
        recordAt(transcript.receiver.result(transcript.receiver.command('wait', 1)).value, 'event', 'payload', 'data')[field] = 'unrelated';
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(
        [
            ['rtc-with-ws-fallback', 'ws', true],
            ['rtc-with-ws-fallback', 'rtc', true],
            ['rtc', 'ws', false],
            ['ws', 'rtc', false]
        ] as const
    )('on the %s cell, a recovered original that arrived over %s is accepted: %s', (carrier, transport, accepted) => {
        // D56: the fallback cell hands a held RTC leg to WS, so either leg may deliver the recovered original.
        const transcript = new IdentityTranscript('reload', carrier);
        recordAt(transcript.receiver.result(transcript.receiver.command('wait', 1)).value, 'event', 'payload', 'data')
            .transport = transport;
        expect(assessAlmConformanceIdentity(transcript.input()).length === 0).toBe(accepted);
    });

    it.each(
        [
            ['receive-submission', 'rtc', true],
            ['receive-submission', 'ws', false],
            ['receive-replacement', 'rtc', true],
            ['receive-replacement', 'ws', false]
        ] as const
    )('on the rtc-with-ws-fallback cell, the lifecycle %s that arrived over %s is accepted: %s', (name, transport, accepted) => {
        // The lifecycle sends that reach the receiver are never held, so no hand-over moves them off their first carrier.
        const transcript = new IdentityTranscript('lifecycle', 'rtc-with-ws-fallback');
        const wait = transcript.receiver.commands.find((command) => command.commandId?.endsWith(name));
        if (wait === undefined) {
            throw new Error(`Missing lifecycle wait: ${name}.`);
        }
        recordAt(transcript.receiver.result(wait).value, 'event', 'payload', 'data').transport = transport;
        expect(assessAlmConformanceIdentity(transcript.input()).length === 0).toBe(accepted);
    });

    it.each(['state', 'enqueued', 'submitted', 'handleId'] as const)('rejects invalid retained %s', (field) => {
        const transcript = new IdentityTranscript('reload');
        recordAt(transcript.sender.result(transcript.sender.command('messages.observe')).value)[field] = field === 'enqueued'
            ? false
            : field === 'submitted'
            ? true
            : field === 'state'
            ? 'pending-authority'
            : 'other';
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(['state', 'handleId', 'authored-handle'] as const)('rejects missing original handle loss via %s', (defect) => {
        const transcript = new IdentityTranscript('reload');
        const observe = transcript.sender.command('messages.observe', 1);
        if (defect === 'authored-handle') {
            transcript.sender.replaceCommand({ ...observe, handleId: 'unrelated' });
        }
        else {
            recordAt(transcript.sender.result(observe).value)[defect] = defect === 'state' ? 'queued' : 'unrelated';
        }
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(
        ['no-write', 'work-write-only', 'same-write', 'decreased-owner', 'missing-owner', 'missing-bucket', 'negative-baseline', 'nonfinite-held'] as const
    )(
        'rejects storage evidence %s despite positive totals',
        (defect) => {
            const transcript = new IdentityTranscript('reload');
            const baseline = recordAt(transcript.sender.result(transcript.sender.command('storage.counters')).value);
            const held = recordAt(transcript.sender.result(transcript.sender.command('storage.counters', 1)).value);
            if (defect === 'no-write') {
                delete recordAt(held, 'byKind').write;
            }
            if (defect === 'work-write-only') {
                held.byKind = { 'work-write': 9 };
            }
            if (defect === 'same-write') {
                recordAt(held, 'byKind').write = 1;
            }
            if (defect === 'decreased-owner') {
                recordAt(held, 'byOwner')['al-work'] = 1;
            }
            if (defect === 'missing-owner') {
                delete recordAt(baseline, 'byOwner')['al-admission'];
            }
            if (defect === 'missing-bucket') {
                delete baseline.byKind;
            }
            if (defect === 'negative-baseline') {
                recordAt(baseline, 'byKind').write = -1;
            }
            if (defect === 'nonfinite-held') {
                recordAt(held, 'byOwner')['al-work'] = Number.NaN;
            }
            expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
        }
    );

    it.each(['missing', 'wrong-type', 'wrong-action', 'finite-lifetime', 'extra-match'] as const)(
        'rejects %s native hold on a possible fallback carrier',
        (defect) => {
            const transcript = new IdentityTranscript('reload', 'rtc-with-ws-fallback');
            const hold = transcript.sender.command('fault.inject', 1);
            if (hold.carrier === 'storage' || hold.carrier === 'product-socket') {
                throw new Error('The reload hold is a transport fault.');
            }
            if (defect === 'missing') {
                transcript.sender.removeCommand(hold);
            }
            if (defect === 'wrong-type') {
                transcript.sender.replaceCommand({ ...hold, match: { typeId: 'another' } });
            }
            if (defect === 'wrong-action') {
                transcript.sender.replaceCommand({ ...hold, carrier: 'ws', action: 'drop' });
            }
            if (defect === 'finite-lifetime') {
                transcript.sender.replaceCommand({ ...hold, remaining: 1 });
            }
            if (defect === 'extra-match') {
                transcript.sender.replaceCommand({ ...hold, match: { ...hold.match, msgId: 'not-the-original' } });
            }
            expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
        }
    );

    it.each(['send-after-suffix', 'nested-send-after-suffix', 'nested-release-before-reload', 'close-before-reload'] as const)(
        'rejects hidden work %s',
        (defect) => {
            const transcript = new IdentityTranscript('reload');
            const sender = transcript.sender;
            const send = sender.command('messages.send');
            const extra: RallarBlackBoxTestCommand = { ...send, commandId: 'unmarked-original-resend', payload: {} };
            if (defect === 'send-after-suffix') {
                sender.append(extra);
            }
            if (defect === 'nested-send-after-suffix') {
                sender.append({ kind: 'loop', commandId: 'hidden-resend', count: 1, commands: [extra] });
            }
            if (defect === 'nested-release-before-reload' || defect === 'close-before-reload') {
                const assertion = sender.commands.find((command) => command.commandId?.endsWith('assert-storage-write'))!;
                const hold = sender.command('fault.inject');
                if (hold.carrier === 'product-socket') {
                    throw new Error('The reload hold is a transport fault.');
                }
                sender.replaceCommand(
                    defect === 'close-before-reload'
                        ? { kind: 'close', commandId: assertion.commandId }
                        : { kind: 'parallel', commandId: assertion.commandId, groups: [{ commands: [{ ...hold, remaining: 0 }] }] }
                );
            }
            expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
        }
    );

    it.each(['reload-result', 'absence-result', 'failed-assertion', 'authored-restore', 'storage-reset'] as const)(
        'rejects concealed reload prerequisite defect %s',
        (defect) => {
            const transcript = new IdentityTranscript('reload');
            if (defect === 'reload-result') {
                recordAt(transcript.sender.result(transcript.sender.command('agent.reload')).value).reloading = false;
            }
            if (defect === 'absence-result') {
                recordAt(transcript.receiver.result(transcript.receiver.command('wait')).value).matched = true;
            }
            if (defect === 'failed-assertion') {
                const result = transcript.sender.result(transcript.sender.command('assert'));
                transcript.sender.replaceResult({ ...result, ok: false, status: 'failed' });
            }
            if (defect === 'authored-restore') {
                const reconnect = transcript.sender.command('rtc.connect', 1);
                transcript.sender.replaceCommand({ ...reconnect, rallar: { ...reconnect.rallar, username: 'fresh-login' } });
            }
            if (defect === 'storage-reset') {
                transcript.sender.replaceCommand({ ...transcript.sender.command('storage.counters'), reset: true });
            }
            expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
        }
    );

    it('rejects a reload suffix wait other than a recovery read on the storage topic', () => {
        const transcript = new IdentityTranscript('reload');
        const recovery = transcript.sender.commands.find((command) => command.commandId?.endsWith('-recovered-session-inbound'));
        if (recovery?.kind !== 'wait') {
            throw new Error('The reload suffix has no recovery wait.');
        }
        transcript.sender.replaceCommand({ ...recovery, match: { kind: 'message', payloadPath: 'data.payload', equals: {} } });
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it.each(['invalid', -1, Number.NaN])('rejects malformed other baseline kind %s when write is omitted', (invalid) => {
        const transcript = new IdentityTranscript('reload');
        recordAt(transcript.sender.result(transcript.sender.command('storage.counters')).value).byKind = { read: invalid };
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('rejects malformed unrelated held counts even with a positive write delta', () => {
        const transcript = new IdentityTranscript('reload');
        recordAt(transcript.sender.result(transcript.sender.command('storage.counters', 1)).value, 'byKind').read = Number.POSITIVE_INFINITY;
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('requires original recovery inside its authored receiver checkpoint', () => {
        const transcript = new IdentityTranscript('reload');
        const receive = transcript.receiver.command('wait', 1);
        const index = transcript.receiver.commands.indexOf(receive);
        transcript.receiver.commands.splice(index, 1);
        transcript.receiver.commands.push(receive);
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('rejects a receiver subscription reconnect before a later checkpoint', () => {
        const transcript = new IdentityTranscript('combined');
        const sender = transcript.receiver;
        const health = sender.command('health', 2);
        const reconnect = { ...sender.command('rtc.connect'), commandId: 'receiver-reconnect' };
        sender.append(reconnect);
        sender.commands.pop();
        sender.commands.splice(sender.commands.indexOf(health), 0, reconnect);
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('rejects hidden receiver child failure after the final recovery boundary', () => {
        const transcript = new IdentityTranscript('reload');
        const hidden: RallarBlackBoxTestCommand = {
            kind: 'loop',
            commandId: 'hidden-receiver-work',
            count: 1,
            commands: [{ kind: 'stats', commandId: 'hidden-failure' }]
        };
        transcript.receiver.append(hidden);
        transcript.receiver.replaceResult({
            ...transcript.receiver.result(hidden),
            value: { results: [{ ...transcriptResult('hidden-failure', 'stats', {}), ok: false, status: 'failed' }] }
        });
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('rejects fallback hold IDs that overwrite the other native carrier hold', () => {
        const transcript = new IdentityTranscript('reload', 'rtc-with-ws-fallback');
        const first = transcript.sender.command('fault.inject');
        const second = transcript.sender.command('fault.inject', 1);
        transcript.sender.replaceCommand({ ...second, faultId: first.faultId });
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('rejects the sole receiver connect moved beyond initial readiness', () => {
        const transcript = new IdentityTranscript('combined');
        const receiver = transcript.receiver;
        const connect = receiver.command('rtc.connect');
        const laterHealth = receiver.command('health', 2);
        receiver.commands.splice(receiver.commands.indexOf(connect), 1);
        receiver.commands.splice(receiver.commands.indexOf(laterHealth), 0, connect);
        expect(assessAlmConformanceIdentity(transcript.input())).not.toEqual([]);
    });

    it('accepts one sender and two declared recipients, each with exactly one complete envelope (D45)', () => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('lifecycle').threeRoleInput())).toEqual([]);
    });

    it('rejects a run that declares recipient-b but carries no recipient-b envelope', () => {
        const transcript = new IdentityTranscript('lifecycle');
        expect(assessAlmConformanceIdentity(transcript.threeRoleInput([transcript.receiver])))
            .toEqual(['recipient-b: a declared role needs exactly one envelope.']);
    });

    it('rejects a declared recipient-b whose envelope is missing authored command evidence', () => {
        const transcript = new IdentityTranscript('lifecycle');
        const recipientB = transcript.recipientB();
        recipientB.results.pop();
        const issues = assessAlmConformanceIdentity(transcript.threeRoleInput([transcript.receiver, recipientB]));
        expect(issues.some((issue) => issue.startsWith('recipient-b:'))).toBe(true);
    });

    it('rejects a recipient-b envelope in a run that declares only the sender and the receiver', () => {
        const transcript = new IdentityTranscript('lifecycle');
        expect(assessAlmConformanceIdentity({ ...transcript.threeRoleInput(), roles: ['sender', 'receiver'] }))
            .toEqual(['recipient-b: the run does not declare this role.']);
    });

    it('names a declaration that leaves out the receiver in its own words, beside the envelope it leaves undeclared', () => {
        const transcript = new IdentityTranscript('lifecycle');
        expect(assessAlmConformanceIdentity({ ...transcript.input(), roles: ['sender'] })).toEqual([
            'receiver: every ALM scenario declares this role.',
            'receiver: the run does not declare this role.'
        ]);
    });

    it('reports every role defect of a run at once', () => {
        const transcript = new IdentityTranscript('lifecycle');
        const input = transcript.threeRoleInput([transcript.receiver]);
        const shared = {
            ...input,
            roles: [...input.roles, 'sender'] as const,
            participants: input.participants.map((participant) => participant.role === 'receiver' ? { ...participant, agentId: 'sender' } : participant)
        };
        expect(assessAlmConformanceIdentity(shared)).toEqual([
            'sender: the run declares this role more than once.',
            'recipient-b: a declared role needs exactly one envelope.',
            'ALM identity assessment requires one distinct agent per role.'
        ]);
    });

    it('rejects two envelopes for one declared recipient role and one agent standing in for two roles', () => {
        const transcript = new IdentityTranscript('lifecycle');
        const input = transcript.threeRoleInput([transcript.receiver, transcript.recipientB(), transcript.recipientB()]);
        const twice = {
            ...input,
            participants: input.participants.map((participant, index) => index === 3 ? { ...participant, agentId: 'other' } : participant)
        };
        expect(assessAlmConformanceIdentity(twice)).toEqual(['recipient-b: a declared role needs exactly one envelope.']);
        const shared = transcript.threeRoleInput();
        expect(
            assessAlmConformanceIdentity({
                ...shared,
                participants: shared.participants.map((participant) =>
                    participant.role === 'recipient-b' ? { ...participant, agentId: 'receiver' } : participant
                )
            })
        ).toEqual(['ALM identity assessment requires one distinct agent per role.']);
    });

    it('rejects a receiver trace that differs from the sender trace', () => {
        const transcript = new IdentityTranscript('lifecycle');
        const result = transcript.receiver.results.find((entry) => entry.kind === 'wait' && isJsonRecordValue(entry.value) && entry.value.matched === true)!;
        const data = recordAt(result.value, 'event', 'payload', 'data');
        data.traceId = 'trace-other';
        const sendCommandId = String(data.msgId).slice('original:'.length);
        expect(assessAlmConformanceIdentity(transcript.input()))
            .toContain(`${sendCommandId}: receiver envelope does not match the actual generated message.`);
    });

    it('rejects a send result without a trace', () => {
        const transcript = new IdentityTranscript('lifecycle');
        const sender = transcript.sender;
        const send = sender.command('messages.send');
        const { traceId: _traceId, ...untraced } = recordAt(sender.result(send).value);
        sender.replaceResult({ ...sender.result(send), value: untraced });
        expect(assessAlmConformanceIdentity(transcript.input())).toContain(`${send.commandId}: generated trace identity is missing or invalid.`);
    });

    it('proves the fallback cell: the ws arrival in messages.received carries the sender trace', () => {
        const transcript = new IdentityTranscript('fallback-within-deadline', 'rtc-with-ws-fallback');
        const send = transcript.sender.command('messages.send');
        const receiver = transcript.receiver;
        const count = receiver.commands.find((command) => command.kind === 'messages.received' && command.absent !== true)!;
        const copy = { msgId: `original:${send.commandId}`, traceId: `trace-${send.commandId}`, corrId: `original:${send.commandId}`, transport: 'ws' };
        const withCopies = (received: readonly Record<string, string>[]) => {
            receiver.replaceResult({ ...receiver.result(count), value: { ...recordAt(receiver.result(count).value), received } });
            return assessAlmConformanceIdentity(transcript.input());
        };
        expect(withCopies([copy])).toEqual([]);
        expect(withCopies([{ ...copy, traceId: 'trace-other' }])).toEqual([`${send.commandId}: a received copy carries another trace.`]);
        expect(withCopies([])).toEqual([`${send.commandId}: no received copy joins the fallback send.`]);
    });

    // The local lane assesses exactly the senders this admits, so each kind of evidence must count on its own.
    it.each(
        [
            ['a fallback-marker send', 'fallback-within-deadline', 'rtc-with-ws-fallback'],
            ['a traced request', 'server-originated', 'ws'],
            ['pinned receipt roles', 'delivery-baseline', 'ws']
        ] as const
    )('counts a sender whose evidence is %s', (_label, scenarioId, carrier) => {
        expect(hasAlmIdentityEvidence(toGeneratedScenario(scenarioId, carrier, undefined).sender)).toBe(true);
    });

    it('does not count a sender whose plain send pins no receipt roles', () => {
        const { sender } = toGeneratedScenario('delivery-baseline', 'ws', undefined);
        const { almReceiptRoles: _pinned, ...metadata } = sender.metadata ?? {};
        expect(hasAlmIdentityEvidence({ ...sender, metadata })).toBe(false);
    });

    it('counts a sender whose only evidence is a relayed receipt pin', () => {
        const { sender } = toGeneratedScenario('delivery-baseline', 'ws', undefined);
        const { almReceiptRoles: _pinned, ...metadata } = sender.metadata ?? {};
        const relayedPin = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((scenario) => scenario.scenarioKey === 'receipted-relay-path')?.sender.metadata?.almRelayedReceiptOrigins;

        expect(relayedPin).toBeDefined();
        expect(hasAlmIdentityEvidence({ ...sender, metadata: { ...metadata, almRelayedReceiptOrigins: relayedPin } })).toBe(true);
    });

    it('raises nothing for a non-fallback identity send whose receiver count lists no copy', () => {
        const transcript = new IdentityTranscript('lifecycle');
        expect(assessAlmConformanceIdentity(withLifecycleCount(transcript, []))).toEqual([]);
    });

    it('rejects a received copy on a transport its send cannot arrive on', () => {
        const transcript = new IdentityTranscript('lifecycle', 'ws');
        const send = transcript.sender.command('messages.send');
        const copy = { msgId: `original:${send.commandId}`, traceId: `trace-${send.commandId}`, corrId: `original:${send.commandId}`, transport: 'rtc' };
        expect(assessAlmConformanceIdentity(withLifecycleCount(transcript, [copy])))
            .toEqual([`${send.commandId}: a received copy arrived on another transport.`]);
    });

    it.each(
        [
            ['without a received list', undefined],
            ['listing a copy without its trace', [{ msgId: 'original:any', corrId: 'original:any', transport: 'ws' }]]
        ] as const
    )('rejects a receiver count %s', (_label, received) => {
        const transcript = new IdentityTranscript('lifecycle', 'ws');
        const send = transcript.sender.command('messages.send');
        expect(assessAlmConformanceIdentity(withLifecycleCount(transcript, received)))
            .toContain(`${send.commandId}: a receiver count lists malformed received copies.`);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)('rejects a recovered %s reload original that carries another trace', (carrier) => {
        const transcript = new IdentityTranscript('reload', carrier);
        const [checkpoint] = toAlmReloadCheckpoints(transcript.sender.recipe.metadata?.almReloadCheckpoints) ?? [];
        const recovered = transcript.receiver.results.find((entry) => entry.kind === 'wait' && isJsonRecordValue(entry.value) && entry.value.matched === true)!;
        recordAt(recovered.value, 'event', 'payload', 'data').traceId = 'trace-other';
        expect(assessAlmConformanceIdentity(transcript.input()))
            .toContain(`${checkpoint.key}: the recovered original must carry the original send's trace.`);
    });

    // The cell's defects are pinned on its assessor (alm-server-originated-identity.test.ts); this joins it to the entry.
    it('joins the server-originated cell: each traced request reaches the receiver and the admin read confirms it', () => {
        expect(assessAlmConformanceIdentity(new IdentityTranscript('server-originated').input())).toEqual([]);
    });

    it('reports the server-originated assessor\'s issue through the entry', () => {
        const transcript = new IdentityTranscript('server-originated');
        const request = transcript.sender.command('http.request', 3);
        const read = transcript.receiver.command('http.request', 2);
        recordAt(transcript.receiver.result(read).value, 'body', 'almReceipts', 'diagnostics').messages = [];
        expect(assessAlmConformanceIdentity(transcript.input()))
            .toEqual([`${request.commandId}: the receiver's admin read lists no receipt of the trace it confirmed.`]);
    });

    it.each(['missing', 'mismatched', 'duplicate'] as const)('rejects %s authored checkpoint contracts', (defect) => {
        const transcript = new IdentityTranscript('reload');
        const input = transcript.input();
        const sender = input.participants[0];
        const metadata = sender.recipe.metadata;
        const checkpoints = metadata?.almReloadCheckpoints;
        if (!Array.isArray(checkpoints)) {
            throw new Error('Missing generated test checkpoints.');
        }
        const changed = defect === 'missing' ? {} : {
            ...metadata,
            almReloadCheckpoints: defect === 'duplicate'
                ? [...checkpoints, ...checkpoints]
                : [{ ...recordAt(checkpoints[0]), receiverRecoveryEnd: 'wrong-boundary' }]
        };
        expect(
            assessAlmConformanceIdentity({ ...input, participants: [{ ...sender, recipe: { ...sender.recipe, metadata: changed } }, input.participants[1]] })
        ).not.toEqual([]);
    });
});

/** The lifecycle receiver authors no count; this appends one presence count for the first send's typeId. */
function withLifecycleCount(
    transcript: IdentityTranscript,
    received: readonly Readonly<Record<string, string>>[] | undefined
): AlmConformanceIdentityInput {
    const [send] = transcript.sender.commands.filter(isRallarBlackBoxTestMessagesSendCommand);
    const count: RallarBlackBoxTestCommand = {
        kind: 'messages.received',
        commandId: 'lifecycle-received-count',
        typeId: send.typeId,
        count: 1,
        windowMs: 1_000
    };
    transcript.receiver.append(count);
    transcript.receiver.replaceResult({
        ...transcript.receiver.result(count),
        value: { typeId: send.typeId, count: 1, observed: received?.length ?? 0, absent: false, ...(received === undefined ? {} : { received }) }
    });
    return transcript.input();
}

namespace IdentityTranscript {
    export type Kind = 'lifecycle' | 'reload' | 'combined' | 'fallback-within-deadline' | 'server-originated';
}

class IdentityTranscript {
    readonly sender: ParticipantTranscript;
    readonly receiver: ParticipantTranscript;

    constructor(kind: IdentityTranscript.Kind, carrier: AlmConformanceCarrier = 'ws', cellSettle?: AlmCellBarrieredSettle) {
        const recipes = transcriptRecipes(kind, carrier, cellSettle);
        this.sender = new ParticipantTranscript('sender', recipes.sender, recipes.sender);
        this.receiver = new ParticipantTranscript('receiver', recipes.receiver, recipes.sender);
    }

    input(): AlmConformanceIdentityInput {
        return { runId: 'run', roles: ['sender', 'receiver'], participants: [this.sender.participant(), this.receiver.participant()] };
    }

    /** A second recipient under its own agent, running what the receiver runs. */
    recipientB(): ParticipantTranscript {
        const recipe = this.receiver.recipe;
        return new ParticipantTranscript('recipient-b', { ...recipe, recipeId: `${recipe.recipeId}-b` }, this.sender.recipe);
    }

    threeRoleInput(recipients: readonly ParticipantTranscript[] = [this.receiver, this.recipientB()]): AlmConformanceIdentityInput {
        return {
            runId: 'run',
            roles: ['sender', 'receiver', 'recipient-b'],
            participants: [this.sender, ...recipients].map((participant) => participant.participant())
        };
    }
}

/** Every declared role's generated recipe, recorded as a transcript the way the reload pair's roles are. */
function toScenarioIdentityInput(scenario: AlmConformanceScenario): AlmConformanceIdentityInput {
    return {
        runId: 'run',
        roles: scenario.roles,
        participants: scenario.roles.map((role) => new ParticipantTranscript(role, toAlmConformanceRoleRecipe(scenario, role)!, scenario.sender).participant())
    };
}

class ParticipantTranscript {
    readonly role: AlmConformanceRole;
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly commands: RallarBlackBoxTestCommand[];
    readonly results: RallarBlackBoxTestResult[];

    constructor(
        role: AlmConformanceRole,
        recipe: RallarBlackBoxTestRecipe,
        sender: RallarBlackBoxTestRecipe
    ) {
        this.role = role;
        this.recipe = recipe;
        this.commands = structuredClone([...recipe.commands]);
        this.results = toTranscriptResults({ role, commands: this.commands, sender });
    }

    command<Kind extends RallarBlackBoxTestCommand['kind']>(kind: Kind, occurrence = 0): Extract<RallarBlackBoxTestCommand, { kind: Kind; }> {
        const command =
            this.commands.filter((candidate): candidate is Extract<RallarBlackBoxTestCommand, { kind: Kind; }> => candidate.kind === kind)[occurrence];
        if (!command) {
            throw new Error(`Missing transcript command: ${kind}.`);
        }
        return command;
    }

    replaceCommand(command: RallarBlackBoxTestCommand): void {
        const index = this.commands.findIndex((candidate) => candidate.commandId === command.commandId);
        this.commands[index] = command;
        this.replaceResult({ ...this.results[index], kind: command.kind });
    }

    removeCommand(command: RallarBlackBoxTestCommand): void {
        const index = this.commands.indexOf(command);
        this.commands.splice(index, 1);
        this.results.splice(index, 1);
    }

    append(command: RallarBlackBoxTestCommand): void {
        this.commands.push(command);
        this.results.push(transcriptResult(command.commandId!, command.kind, {}));
    }

    result(command: RallarBlackBoxTestCommand): RallarBlackBoxTestResult {
        const result = this.results.find((entry) => entry.commandId === command.commandId);
        if (!result) {
            throw new Error('Missing test transcript command.');
        }
        return result;
    }

    replaceResult(result: RallarBlackBoxTestResult): void {
        this.results[this.results.findIndex((entry) => entry.commandId === result.commandId)] = result;
    }

    participant(): AlmConformanceIdentityParticipant {
        const commandId = `${this.role}-root`;
        return {
            role: this.role,
            agentId: this.role,
            commandId,
            recipe: { ...this.recipe, commands: this.commands },
            result: {
                kind: 'result',
                protocolVersion: 1,
                runId: 'run',
                agentId: this.role,
                commandId,
                ok: true,
                result: transcriptResult(commandId, 'recipe.run', { recipeId: this.recipe.recipeId, results: this.results })
            }
        };
    }
}

const TRANSCRIPT_SCENARIO_IDS: Readonly<Record<Exclude<IdentityTranscript.Kind, 'combined'>, string>> = {
    lifecycle: 'delivery-lifecycle',
    reload: 'delivery-reload',
    'fallback-within-deadline': 'fallback-within-deadline',
    'server-originated': 'server-originated'
};

function transcriptRecipes(kind: IdentityTranscript.Kind, carrier: AlmConformanceCarrier, cellSettle: AlmCellBarrieredSettle | undefined) {
    if (kind === 'combined') {
        const recipes = createAlmConformance2AgentEntry().manifest.recipes;
        const sender = recipes.find((entry) => entry.role === 'sender')?.recipe;
        const receiver = recipes.find((entry) => entry.role === 'receiver')?.recipe;
        if (!sender || !receiver) {
            throw new Error('Generated combined recipes missing.');
        }
        return { sender, receiver };
    }
    return toGeneratedScenario(TRANSCRIPT_SCENARIO_IDS[kind], carrier, cellSettle);
}

function toGeneratedScenario(
    scenarioId: string,
    carrier: AlmConformanceCarrier,
    cellSettle: AlmCellBarrieredSettle | undefined
): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes({
        group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        carrier,
        typeId: 'identity',
        senderConnection: 'sender',
        receiverConnection: 'receiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent', 'addressed'],
        principalIdsByRole: {},
        ...(cellSettle === undefined ? {} : { cellSettle })
    }).find((candidate) => candidate.scenarioId === scenarioId);
    if (!scenario) {
        throw new Error('Generated identity scenario missing.');
    }
    return scenario;
}

interface TranscriptResultsInput {
    readonly role: AlmConformanceRole;
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly sender: RallarBlackBoxTestRecipe;
}

function toTranscriptResults({ role, commands, sender }: TranscriptResultsInput): RallarBlackBoxTestResult[] {
    let document = 100;
    return commands.map((command) => {
        if (command.kind === 'agent.reload') {
            document += 100;
        }
        return transcriptResult(command.commandId!, command.kind, transcriptValue({ command, role, document, sender }));
    });
}

interface TranscriptValueInput {
    readonly command: RallarBlackBoxTestCommand;
    readonly role: AlmConformanceRole;
    readonly document: number;
    readonly sender: RallarBlackBoxTestRecipe;
}

function transcriptValue({ command, role, document, sender }: TranscriptValueInput): ApiJsonObject {
    if (isRallarBlackBoxTestMessagesSendCommand(command)) {
        return {
            msgId: `original:${command.commandId}`,
            ...(command.handleId === undefined ? {} : { handleId: command.handleId }),
            carrier: command.carrier,
            traceId: `trace-${command.commandId}`,
            corrId: `original:${command.commandId}`
        };
    }
    if (command.kind === 'agent.reload') {
        return { reloading: true, ...(command.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: command.readyTimeoutMs }) };
    }
    if (command.kind === 'wait' && command.absent === true) {
        return { absent: true, matched: false };
    }
    if (command.kind === 'rtc.connect') {
        return { document: { origin: 'https://example.test', timeOrigin: document }, clientId: role, sessionId: `${role}-session` };
    }
    if (command.kind === 'health') {
        return { rallar: { document: { origin: 'https://example.test', timeOrigin: document }, session: { clientId: role, sessionId: `${role}-session` } } };
    }
    if (command.kind === 'storage.counters') {
        const held = command.commandId?.endsWith('storage-counters-held');
        return {
            total: held ? 9 : 3,
            byOwner: { 'al-admission': held ? 4 : 1, 'al-work': held ? 5 : 2 },
            byKind: { write: held ? 2 : 1, 'work-read': held ? 4 : 0 }
        };
    }
    if (command.kind === 'messages.observe') {
        return {
            handleId: command.handleId,
            state: command.state.length === 1 ? command.state[0] : 'accepted',
            enqueued: true,
            submitted: false
        };
    }
    if (command.kind === 'messages.receipts') {
        return toTranscriptReceiptValue(command.handleId, sender);
    }
    if (command.kind === 'messages.received' && command.commandId?.includes('-relayed-loss-repair-') === true) {
        return toTranscriptRelayedLossArrivals(command, role);
    }
    if (command.kind === 'messages.received') {
        return {
            typeId: command.typeId,
            count: command.count,
            observed: command.absent === true ? 0 : command.count,
            absent: command.absent === true,
            received: command.absent === true ? [] : toTranscriptReceivedCopies(command.typeId, sender)
        };
    }
    if (command.kind === 'http.request') {
        return toTranscriptHttpValue(command, sender);
    }
    if (command.kind === 'fault.inject' && command.commandId?.endsWith('-relay-loss-receiver-release') && role === 'recipient-b') {
        // The relay of a three-page path lost its forward of the owner's fifth, as the relay-loss pin reads after the run.
        return { acted: { rewrite: 1 } };
    }
    if (command.kind === 'parallel' && command.commandId?.endsWith('-lost-record')) {
        return toTranscriptLostRecordValue(command, role);
    }
    if (command.kind === 'parallel' && command.commandId?.endsWith('-relay-forwards')) {
        return toTranscriptRelayForwardsValue(command, role);
    }
    const tracedDelta = command.kind === 'wait' ? command.match.payloadFields?.['data.traceId'] : undefined;
    if (typeof tracedDelta === 'string') {
        return toTranscriptDelta(tracedDelta);
    }
    if (command.kind === 'wait' && command.absent !== true) {
        const sent = sender.commands.filter(isRallarBlackBoxTestMessagesSendCommand).find((candidate) =>
            isSameJsonValue(decodeJsonValue(candidate.payload), command.match.equals)
        );
        if (sent?.kind !== 'messages.send') {
            return {};
        }
        const payload = decodeJsonValue(sent.payload);
        if (payload === undefined) {
            throw new Error('Generated transcript message must have a JSON payload.');
        }
        return {
            matched: true,
            event: {
                kind: 'message',
                payload: {
                    data: {
                        msgId: `original:${sent.commandId}`,
                        typeId: sent.typeId,
                        transport: sent.carrier === 'ws' ? 'ws' : 'rtc',
                        payload,
                        traceId: `trace-${sent.commandId}`,
                        corrId: `original:${sent.commandId}`
                    }
                }
            }
        };
    }
    return {};
}

/**
 * The sender's ending receipt names, in each recipient list, the sessions of the roles its pin declares for the
 * handle; a send the sender pins no roles for confirms the receiver alone, as the addressed family reads it.
 */
function toTranscriptReceiptValue(handleId: string, sender: RallarBlackBoxTestRecipe): ApiJsonObject {
    const pinned = readAlmReceiptRolesEntries(sender).find((entry) => entry.handleId === handleId);
    const sessions = (roles: readonly string[]) => roles.map((role) => `${role}-session`);
    const roles = pinned ?? { confirmed: ['receiver'], unconfirmed: [], outsideAudience: [] };
    return {
        handleId,
        confirmedHopPeerIds: ['receiver-session'],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: sessions([...roles.confirmed, ...roles.unconfirmed, ...roles.outsideAudience]),
        confirmedRecipientPeerIds: sessions(roles.confirmed),
        unconfirmedRecipientPeerIds: sessions(roles.unconfirmed),
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: sessions(roles.outsideAudience)
    };
}

/**
 * A page's record of the forwards it relayed: in each group, the receiver's gap NACK at the floor its refusal wait
 * names, refused as the origin's, associated with the NACK the page generated toward the origin, and that NACK's send.
 */
/** Every send of every track the page does not originate, once and in order: no receiver gave a lost send up. */
function toTranscriptRelayedLossArrivals(command: RallarBlackBoxTestMessagesReceivedCommand, role: string): ApiJsonObject {
    const prefix = command.commandId!.slice(0, command.commandId!.indexOf(`-${role}-received-`));
    const origins = ['sender', 'receiver'].filter((origin) => origin !== role);
    return {
        typeId: command.typeId,
        count: command.count,
        observed: origins.length * 6,
        absent: true,
        received: origins.flatMap((origin) => [1, 2, 3, 4, 5, 6].map((seq) => ({ msgId: `original:${prefix}-${origin}-send-${seq}` })))
    };
}

/**
 * The owner's track lost its fifth at the relay (the relay-loss release above): the owner admitted recipient-b's gap
 * request through the relay and then stored a repair. The sender's track lost nothing, so its record matched nothing.
 */
function toTranscriptLostRecordValue(command: RallarBlackBoxTestParallelCommand, role: string): ApiJsonObject {
    const events: Readonly<Record<string, ApiJsonObject>> = role === 'receiver'
        ? {
            'request-5': {
                atEpochMs: 1,
                payload: { data: { kind: 'control-admission', nackFromPeerId: 'relay-session', nackLogicalRecipientPeerId: 'far-leaf-session' } }
            },
            'repair-5': { atEpochMs: 2, payload: { data: { kind: 'commit-phases', origin: 'repair' } } }
        }
        : {};
    return {
        groups: command.groups.map((group) => ({
            groupId: group.groupId ?? null,
            results: group.commands.map((child) => {
                const event = events[group.groupId ?? ''];
                return {
                    originalCommandId: child.commandId ?? null,
                    result: { ok: event !== undefined, value: event === undefined ? { matched: false } : { matched: true, event } }
                };
            })
        }))
    };
}

function toTranscriptRelayForwardsValue(command: RallarBlackBoxTestParallelCommand, role: string): ApiJsonObject {
    const relay = `${role}-session`;
    return {
        groups: command.groups.map((group) => {
            const groupId = group.groupId ?? '';
            const origin = `${groupId.replace(/^forwards-/, '')}-session`;
            const [rejectedWait] = group.commands;
            const requestNumber = rejectedWait?.kind === 'wait'
                ? rejectedWait.match.payloadMinimums?.['data.nackGapRequestNumber'] ?? null
                : null;
            const generated = {
                control: 'nack',
                controlMsgId: `forward:${origin}`,
                logicalRecipientPeerId: 'far-leaf-session',
                fromPeerId: relay,
                toPeerId: origin
            };
            const events: readonly ApiJsonObject[] = [
                {
                    kind: 'control-admission',
                    msgId: `nack:${origin}`,
                    outcome: 'rejected',
                    nackReason: 'gap',
                    nackOrderingKey: `cell:origin:${origin}:0`,
                    nackGapRequestNumber: requestNumber,
                    nackLogicalRecipientPeerId: 'far-leaf-session'
                },
                {
                    kind: 'acknowledgement-association',
                    incoming: { control: 'nack', controlMsgId: `nack:${origin}`, toPeerId: relay },
                    attempts: [{ commit: 'committed', candidate: { ownerPeerId: origin, generated: [generated] } }]
                },
                { kind: 'claim-settled', msgId: `forward:${origin}`, payloadKind: 'send-control', outcome: 'completed' }
            ];
            return {
                groupId,
                results: group.commands.map((child, index) => ({
                    originalCommandId: child.commandId ?? null,
                    result: { ok: true, value: { matched: true, event: { payload: { data: events[index] ?? null } } } }
                }))
            };
        })
    };
}

/** A traced request's response echoes its trace; the admin read lists one receipt per traced sender request. */
function toTranscriptHttpValue(command: RallarBlackBoxTestHttpRequestCommand, sender: RallarBlackBoxTestRecipe): ApiJsonObject {
    const traceId = command.request.headers?.['x-request-id'];
    if (traceId !== undefined) {
        return { status: 200, headers: { 'x-request-id': traceId }, body: {} };
    }
    if (command.request.path !== '/api/admin/operations/realtime') {
        return {};
    }
    const messages = sender.commands.flatMap((sent) => {
        const sentTrace = sent.kind === 'http.request' ? sent.request.headers?.['x-request-id'] : undefined;
        return sentTrace === undefined ? [] : [{
            msgId: `delta:${sentTrace}`,
            mode: 'receiver',
            confirmedPeerIds: ['receiver-session'],
            unconfirmedPeerIds: [],
            lastSettlementKind: 'acknowledgement',
            receiptExhausted: false,
            updatedAtEpochMs: 1,
            traceId: sentTrace
        }];
    });
    return { status: 200, body: { almReceipts: { processLocal: true, diagnostics: { capacity: 256, messages } } } };
}

function toTranscriptDelta(traceId: string): ApiJsonObject {
    return {
        matched: true,
        event: {
            kind: 'message',
            payload: { data: { msgId: `delta:${traceId}`, topicId: 'group-state.event', traceId, payload: { event: { traceId } } } }
        }
    };
}

/** A fallback cell hands its original to WS, so the receiver's count lists the WS copy. */
function toTranscriptReceivedCopies(typeId: string, sender: RallarBlackBoxTestRecipe): ApiJsonObject[] {
    return sender.commands.filter(isRallarBlackBoxTestMessagesSendCommand)
        .filter((sent) => sent.typeId === typeId)
        .map((sent) => ({
            msgId: `original:${sent.commandId}`,
            traceId: `trace-${sent.commandId}`,
            corrId: `original:${sent.commandId}`,
            transport: sent.carrier === 'rtc' ? 'rtc' : 'ws'
        }));
}

function transcriptResult<T>(commandId: string, kind: RallarBlackBoxTestCommand['kind'], value: T): RallarBlackBoxTestResult<T> {
    return { commandId, kind, value, ok: true, status: 'ok', startedAtEpochMs: 1, endedAtEpochMs: 2, durationMs: 1 };
}

function recordAt(value: unknown, ...path: readonly string[]): Record<string, unknown> {
    let current = value;
    for (const field of path) {
        if (!isJsonRecordValue(current)) {
            throw new Error('Malformed test transcript record.');
        }
        current = current[field];
    }
    if (!isJsonRecordValue(current)) {
        throw new Error('Malformed test transcript value.');
    }
    return current;
}
