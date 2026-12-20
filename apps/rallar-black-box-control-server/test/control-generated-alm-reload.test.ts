import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import { toAgentReloadResult } from '@shared-test/rallar-bb-test/alm/browser-control-agent-resume.ts';
import {
    ALM_CONFORMANCE_CARRIERS,
    ALM_CONFORMANCE_SINGLE_HOP_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { CreateAlmConformanceRecipesInput } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toAlmReloadCheckpoints, toAlmReloadPair } from '@shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import { ALM_CARRIER_MATRIX } from '@shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { repairExhausted } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/range-repair/repair-exhausted.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { writeAlmCellStartEvents } from '../../../packages/tests/shared-test/write-alm-cell-start-events.ts';
import { createAlmConformance2AgentEntry } from '../../rallar-black-box/src/hetzner/hetzner-alm-manifest-entries.ts';
import { createRallarBlackBoxControlService } from '../src/control-service.ts';
import {
    AlmReloadPorts,
    type AlmReloadParticipant,
    type PortMessage
} from './support/alm-reload-ports.ts';
import {
    assertRight,
    toControlServiceInput,
    toFleetIdentity,
    toRegisterEnvelope
} from './support/control-service-test-fixtures.ts';
import { recordResult, runSegment } from './support/run-control-segment.ts';
import { takeAgentDispatchableCommands } from './support/take-agent-dispatchable-commands.ts';

/** The same-context family's topic subscription cell grants the sender's and the receiver's principals. */
const SUCCESSOR_PRINCIPAL_IDS = { sender: 'principal-alice', receiver: 'principal-bob' } as const;

for (const replacesDocument of [true, false]) {
    test(`unmodified combined ALM runs every checkpoint and trailing scenario through restored runtime evidence (fresh document=${replacesDocument})`, async () => {
        const manifest = createAlmConformance2AgentEntry().manifest;
        const ports = new AlmReloadPorts(replacesDocument, createFixtureParticipants(false));
        const receiverRecipe = manifest.recipes.find((entry) => entry.role === 'receiver')?.recipe;
        assert(receiverRecipe);
        // The fixture runs the sender's segments to their end first; the receiver's cells open before, as the barriers order them.
        writeAlmCellStartEvents(ports.receiver, receiverRecipe.commands);
        ports.prepareReceiverBarriers(receiverRecipe.commands);
        const input = toControlServiceInput({ now: () => ports.now, runtimeRetentionBounds: { commands: 1, results: 1 } });
        let service = createRallarBlackBoxControlService(input);
        const runId = manifest.controlRunId;
        const agents = ['controller-01', 'controller-02'];
        const register = (): void => {
            for (const agentId of agents) {
                service.receiveClientEnvelope(toRegisterEnvelope({ runId, agentId, identity: toFleetIdentity(agentId, manifest.group) }));
            }
        };
        register();
        assertRight(service.createDistributedRun(manifest));
        assertRight(service.stageDistributedRun(manifest.distributedRunId));
        for (const _phase of ['stage', 'barrier']) {
            for (const [index, agentId] of agents.entries()) {
                for (const command of takeAgentDispatchableCommands(service, runId, agentId)) {
                    await runSegment(service, index === 0 ? ports.sender : ports.receiver, command);
                }
            }
        }
        const started = assertRight(service.startDistributedRun(manifest.distributedRunId));
        const senderRoot = started.commandLinks.find((link) => link.phase === 'start' && link.role === 'sender')!.commandId;
        const root = service.snapshotRun(runId)!.commands.find((command) => command.envelope.commandId === senderRoot)!.envelope;
        const pair = toAlmReloadPair(root.command)!;
        expect(pair.checkpoints.length).toEqual(3);
        for (const checkpoint of pair.checkpoints) {
            const [prefix] = takeAgentDispatchableCommands(service, runId, agents[0]);
            const [ready] = takeAgentDispatchableCommands(service, runId, agents[1]);
            await runSegment(service, ports.receiver, ready);
            await runSegment(service, ports.sender, prefix);
            const entered = ports.beginAbsence();
            const [absence] = takeAgentDispatchableCommands(service, runId, agents[1]);
            const pending = runSegment(service, ports.receiver, absence);
            await entered;
            try {
                expect(takeAgentDispatchableCommands(service, runId, agents[0])).toEqual([]);
            }
            finally {
                ports.finishAbsence();
                await pending;
            }
            const snapshot = service.snapshotForPersistence({ commands: 1, results: 1 });
            assert(snapshot.runs[0].results.some((result) => result.commandId === prefix.commandId));
            const [reload] = takeAgentDispatchableCommands(service, runId, agents[0]);
            expect(reload.command.kind).toEqual('agent.reload');
            assert(reload.command.kind === 'agent.reload');
            const result = toAgentReloadResult({
                commandId: reload.commandId,
                readyTimeoutMs: reload.command.readyTimeoutMs!,
                written: 'written',
                atEpochMs: ports.now
            });
            recordResult(service, reload, result);
            service.markAgentDisconnected(runId, agents[0]);
            ports.replaceSenderDocument();
            service.receiveClientEnvelope(
                toRegisterEnvelope({ runId, agentId: agents[0], completedCommandIds: [reload.commandId], identity: toFleetIdentity(agents[0], manifest.group) })
            );
            const [suffix] = takeAgentDispatchableCommands(service, runId, agents[0]);
            assert(suffix.command.kind === 'recipe.run');
            assert(suffix.recipeExecution?.segment);
            expect(suffix.command.recipe?.commands[suffix.recipeExecution.segment.end - 1]?.commandId).toEqual(checkpoint.senderSuffixEnd);
            await runSegment(service, ports.sender, suffix);
            const [recovery] = takeAgentDispatchableCommands(service, runId, agents[1]);
            await runSegment(service, ports.receiver, recovery);
        }
        // The receiver's original generation is fenced until all recovery checkpoints have completed.
        const pending = service.snapshotForPersistence({ commands: 1, results: 1 });
        service = createRallarBlackBoxControlService(input);
        service.restoreSnapshot(pending);
        register();
        const [senderTrailing] = takeAgentDispatchableCommands(service, runId, agents[0]);
        await runSegment(service, ports.sender, senderTrailing);
        const senderCompleted = service.snapshotForPersistence({ commands: 1, results: 1 });
        assert(senderCompleted.runs[0].results.some((result) => result.commandId === senderRoot));
        const senderValue = senderCompleted.runs[0].results.find((entry) => entry.commandId === senderRoot)?.result?.value;
        assert(isJsonRecordValue(senderValue) && Array.isArray(senderValue.results));
        expect(senderValue.results.map((entry) => isJsonRecordValue(entry) ? entry.commandId : undefined)).toEqual(
            manifest.recipes.find((entry) => entry.role === 'sender')!.recipe!.commands.map((command) => command.commandId)
        );
        service = createRallarBlackBoxControlService(input);
        service.restoreSnapshot(senderCompleted);
        register();
        const [receiverTrailing] = takeAgentDispatchableCommands(service, runId, agents[1]);
        await runSegment(service, ports.receiver, receiverTrailing);
        const completed = service.snapshotDistributedRun(manifest.distributedRunId);
        expect(completed?.state).toEqual(replacesDocument ? 'passed' : 'failed');
        if (!replacesDocument) {
            assert(completed?.rollup.failures.some((failure) => failure.error?.code === 'RALLAR_BB_ALM_IDENTITY_FAILED'));
        }
        expect(ports.messages.filter((message) => isJsonRecordValue(message.command.payload) && message.command.payload.marker === 'delivery-reload').length)
            .toEqual(3);
        expect(service.snapshotForPersistence({ commands: 1, results: 1 }).runs[0].results.length).toEqual(1);
    });
}

for (const carrier of ALM_CONFORMANCE_CARRIERS) {
    test(`the ${carrier} takeover's three recipes run end to end against the fixture's takeover model`, async () => {
        const scenario = createAlmConformanceRecipes({
            group: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
            carrier,
            typeId: 'alm.conformance',
            senderConnection: 'almConformanceSender',
            receiverConnection: 'almConformanceReceiver',
            deadlineMs: 18_000,
            laneFamilies: ['two-agent', 'three-agent', 'same-context'],
            principalIdsByRole: SUCCESSOR_PRINCIPAL_IDS
        }).find((candidate) => candidate.scenarioId === 'durable-takeover');
        assert(scenario?.successor);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
        writeAlmCellStartEvents(ports.receiver, scenario.receiver.commands);

        const owner = await ports.sender.run(toRecipeRun(scenario.sender));
        const held = ports.messages.filter((message) => isJsonRecordValue(message.command.payload) && message.command.payload.marker === 'durable-takeover');
        expect(held.map((message) => message.submitted)).toEqual([false]);
        ports.replaceSenderDocument();
        const successor = await ports.sender.run(toRecipeRun(scenario.successor));
        const receiver = await ports.receiver.run(toRecipeRun(scenario.receiver));

        for (const [role, result] of [['owner', owner], ['successor', successor], ['receiver', receiver]] as const) {
            expect(result.ok).toEqual(true);
        }
        expect(held.map((message) => message.submitted)).toEqual([true]);
        expect(held.map((message) => [message.carrierFallback?.to, message.attemptCarriers.includes('ws')])).toEqual([
            carrier === 'rtc-with-ws-fallback' ? ['ws', true] : [undefined, false]
        ]);
    });
}

test('the rtc-with-ws-fallback owner fails while its held RTC leg never hands over to WS', async () => {
    const scenario = createAlmConformanceRecipes({
        group: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
        carrier: 'rtc-with-ws-fallback',
        typeId: 'alm.conformance',
        senderConnection: 'almConformanceSender',
        receiverConnection: 'almConformanceReceiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent', 'three-agent', 'same-context'],
        principalIdsByRole: SUCCESSOR_PRINCIPAL_IDS
    }).find((candidate) => candidate.scenarioId === 'durable-takeover');
    assert(scenario);
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    ports.handsOverHeldFallback = false;

    const owner = await ports.sender.run(toRecipeRun(scenario.sender));

    expect(owner.ok).toEqual(false);
});

test('the ws owner fails at its stored-end wait while its cancel stores no end', async () => {
    const scenario = createAlmConformanceRecipes(toCatalogInput('ws')).find((candidate) => candidate.scenarioId === 'durable-takeover');
    assert(scenario);
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    ports.storesCancelledEnds = false;

    const owner = await ports.sender.run(toRecipeRun(scenario.sender));

    expect(owner.ok).toEqual(false);
    const results = isJsonRecordValue(owner.value) && Array.isArray(owner.value.results) ? owner.value.results : [];
    expect(
        results.filter((result) => isJsonRecordValue(result) && result.ok === false).map((result) =>
            isJsonRecordValue(result) ? [result.commandId, result.status] : []
        )
    )
        .toEqual([['alm-ws-durable-takeover-sender-cancel-stored-2', 'failed']]);
});

function toCatalogInput(carrier: AlmConformanceCarrier): CreateAlmConformanceRecipesInput {
    return {
        group: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
        carrier,
        typeId: 'alm.conformance',
        senderConnection: 'almConformanceSender',
        receiverConnection: 'almConformanceReceiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent', 'three-agent', 'same-context'],
        principalIdsByRole: SUCCESSOR_PRINCIPAL_IDS
    };
}

function findCatalogScenario(input: CreateAlmConformanceRecipesInput, scenarioId: string): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(input).find((candidate) => candidate.scenarioId === scenarioId);
    assert(scenario);
    return scenario;
}

/**
 * The recipe's commands from the one after `after` up to and including `through`; undefined ends at the last. A named
 * boundary the recipe does not contain fails here, not later as a segment that silently starts or ends elsewhere.
 */
function toSegment(recipe: RallarBlackBoxTestRecipe, after: string | undefined, through: string | undefined): RallarBlackBoxTestRecipe {
    const ids = recipe.commands.map((command) => command.commandId);
    const start = after === undefined ? 0 : findBoundaryIndex(ids, after) + 1;
    const end = through === undefined ? ids.length : findBoundaryIndex(ids, through) + 1;
    return { ...recipe, recipeId: `${recipe.recipeId}:${start}`, commands: recipe.commands.slice(start, end) };
}

function findBoundaryIndex(ids: readonly (string | undefined)[], boundary: string): number {
    const index = ids.indexOf(boundary);
    assert(index >= 0, `segment boundary ${boundary} is not a command of the recipe`);
    return index;
}

function findMarked(ports: AlmReloadPorts, marker: string): readonly PortMessage[] {
    return ports.messages.filter((message) => isJsonRecordValue(message.command.payload) && message.command.payload.marker === marker);
}

for (const carrier of ALM_CONFORMANCE_CARRIERS) {
    test(`the ${carrier} checkpoint-recovery pair restores the interval's checkpoint across the reload`, async () => {
        const { sender, receiver } = findCatalogScenario(toCatalogInput(carrier), 'checkpoint-recovery');
        const [checkpoint] = toAlmReloadCheckpoints(sender.metadata?.almReloadCheckpoints) ?? [];
        assert(checkpoint);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));

        const results = [
            await ports.receiver.run(toRecipeRun(toSegment(receiver, undefined, checkpoint.receiverReadyEnd))),
            await ports.sender.run(toRecipeRun(toSegment(sender, undefined, checkpoint.senderPrefixEnd))),
            await ports.receiver.run(toRecipeRun(toSegment(receiver, checkpoint.receiverReadyEnd, checkpoint.receiverAbsenceEnd)))
        ];
        ports.replaceSenderDocument();
        results.push(
            await ports.sender.run(toRecipeRun(toSegment(sender, checkpoint.senderReload, undefined))),
            await ports.receiver.run(toRecipeRun(toSegment(receiver, checkpoint.receiverAbsenceEnd, undefined)))
        );

        for (const result of results) {
            expect(result.ok).toEqual(true);
        }
        expect(findMarked(ports, 'checkpoint-recovery').map((message) => message.submitted)).toEqual([true]);
    });

    test(`the ${carrier} checkpoint-lag recipes lag, refuse, recover and deliver the admitted sends`, async () => {
        const { sender, receiver } = findCatalogScenario(toCatalogInput(carrier), 'checkpoint-lag');
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);

        const owner = await ports.sender.run(toRecipeRun(sender));
        const received = await ports.receiver.run(toRecipeRun(receiver));

        expect(owner.ok).toEqual(true);
        expect(received.ok).toEqual(true);
        expect(findMarked(ports, 'checkpoint-lag').map((message) => [message.state, message.failure])).toEqual([['acknowledged', undefined], ['failed', {
            kind: 'storage-unavailable',
            cause: 'checkpoint-lag'
        }], ['acknowledged', undefined]]);
    });
}

for (const carrier of ['ws', 'rtc'] as const) {
    test(`the ${carrier} flush-on-hide successor restores what the owner's lifecycle flush saved`, async () => {
        const { sender, receiver, successor } = findCatalogScenario(toCatalogInput(carrier), 'flush-on-hide');
        assert(successor);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);

        const owner = await ports.sender.run(toRecipeRun(sender));
        ports.flushCheckpoints();
        ports.replaceSenderDocument();
        const restored = await ports.sender.run(toRecipeRun(successor));
        const received = await ports.receiver.run(toRecipeRun(receiver));

        for (const [role, result] of [['owner', owner], ['successor', restored], ['receiver', received]] as const) {
            expect(result.ok).toEqual(true);
        }
        expect(findMarked(ports, 'flush-on-hide').map((message) => message.submitted)).toEqual([true]);
    });

    test(`the ${carrier} flush-on-hide successor restores nothing when the owner's page ends unflushed inside the interval`, async () => {
        const { sender, successor } = findCatalogScenario(toCatalogInput(carrier), 'flush-on-hide');
        assert(successor);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));

        await ports.sender.run(toRecipeRun(sender));
        ports.replaceSenderDocument();
        const restored = await ports.sender.run(toRecipeRun(successor));

        expect(restored.ok).toEqual(false);
        expect(findMarked(ports, 'flush-on-hide').map((message) => message.submitted)).toEqual([false]);
    });
}

for (const carrier of ALM_CONFORMANCE_SINGLE_HOP_CARRIERS) {
    test(`the ${carrier} ordering-gap-repair pair holds the second frame, reads the range NACK and delivers all three in order`, async () => {
        const { sender, receiver } = findCatalogScenario(toCatalogInput(carrier), 'ordering-gap-repair');
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);

        const sent = await ports.sender.run(toRecipeRun(sender));
        const received = await ports.receiver.run(toRecipeRun(receiver));

        expect(sent.ok).toEqual(true);
        expect(received.ok).toEqual(true);
        const messages = findMarked(ports, 'ordering-gap-repair');
        expect(messages.map((message) => [message.command.seq, message.buffered, message.failure])).toEqual([
            [1, false, undefined],
            [2, false, undefined],
            [3, false, undefined]
        ]);
        expect([...messages].sort((left, right) => left.deliveredIndex! - right.deliveredIndex!).map((message) => message.command.seq)).toEqual([1, 2, 3]);
        // The fixture clock jumps to the sender's NACK wait's deadline, past every renewal interval, before the release;
        // the send states no budget, so the model charges each request.
        const requester = carrier === 'ws' ? 'server' : 'receiver';
        expect(messages[1].gapRequests).toEqual([1, 2, 3, 4].map((requestNumber) => ({ requester, requestNumber, outcome: 'repaired' })));
    });
}

// The model runs the carriers whose matrix cell ends the send on its exhausted budget; where the cell hands its held send
// to WS instead (rtc-with-ws-fallback), the local lane proves it.
const REPAIR_EXHAUSTED_UNDELIVERED_CARRIERS = repairExhausted.carriers.filter((carrier) => {
    const cell = ALM_CARRIER_MATRIX['repair-budget-exhausted'].cells[carrier];
    return cell.outcome.kind === 'undelivered';
});

for (const carrier of REPAIR_EXHAUSTED_UNDELIVERED_CARRIERS) {
    // The sender opens the gap only once both recipients cued that they delivered the first frame, so the three pages
    // replay in the lane's order around that gate: the first send through its admission, both recipients' arrival and
    // cue, then the rest, which starts with the sender's waits for those cues.
    test(`the ${carrier} repair-exhausted trio keeps the hold, spends each requester's budget of one and reads the second send skipped on a renewal`, async () => {
        // The recipients record their told skips, as the lane's do; the cell waits for the give-up it is told.
        const { sender, receiver, recipientB } = findCatalogScenario({ ...toCatalogInput(carrier), trackBreakListener: 'record' }, 'repair-exhausted');
        assert(recipientB);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));
        const firstSendEnd = `alm-${carrier}-repair-exhausted-sender-assert-admitted-1`;
        const toCueSent = (role: string) => `alm-${carrier}-repair-exhausted-cues-${role}-cue-${role}-delivered-1-sent`;

        const results = [
            await ports.sender.run(toRecipeRun(toSegment(sender, undefined, firstSendEnd))),
            await ports.receiver.run(toRecipeRun(toSegment(receiver, undefined, toCueSent('receiver')))),
            await ports.recipientB.run(toRecipeRun(toSegment(recipientB, undefined, toCueSent('recipient-b')))),
            await ports.sender.run(toRecipeRun(toSegment(sender, firstSendEnd, undefined))),
            await ports.receiver.run(toRecipeRun(toSegment(receiver, toCueSent('receiver'), undefined))),
            await ports.recipientB.run(toRecipeRun(toSegment(recipientB, toCueSent('recipient-b'), undefined)))
        ];

        for (const result of results) {
            expect(result.ok).toEqual(true);
        }
        // Over ws the server holds the third and fourth behind the second; over rtc each receiver, a browser session,
        // gives the second up and hands them on, acknowledging the released third as the release does
        // (`computeBufferedAcknowledgements`), so the model reads both receipts complete.
        const heldBehind = carrier === 'ws';
        expect(findMarked(ports, 'repair-exhausted').map((message) => [message.command.seq, message.state, message.buffered, message.failure])).toEqual([
            [1, 'acknowledged', false, undefined],
            [2, 'failed', false, { kind: 'skipped', reason: 'repair-exhausted' }],
            [3, heldBehind ? 'transport-accepted' : 'acknowledged', heldBehind, undefined],
            [4, heldBehind ? 'transport-accepted' : 'acknowledged', heldBehind, undefined]
        ]);
        // Over rtc each receiver orders the track: each one's first report spends its own budget of one, and the
        // receiver's first renewal, numbered 2, finds its one attempt spent. Over ws the WS server orders it and is the one
        // requester: its first report spends the budget and its renewal finds it spent. The fixture clock passes the
        // renewal interval at the sender's NACK wait, before the fourth frame, so no report of that frame follows the
        // settlement.
        const gapRequests: PortMessage['gapRequests'] = carrier === 'ws'
            ? [
                { requester: 'server', requestNumber: 1, outcome: 'repaired' },
                { requester: 'server', requestNumber: 2, outcome: 'exhausted' }
            ]
            : [
                { requester: 'receiver', requestNumber: 1, outcome: 'repaired' },
                { requester: 'recipient-b', requestNumber: 1, outcome: 'repaired' },
                { requester: 'receiver', requestNumber: 2, outcome: 'exhausted' }
            ];
        expect(findMarked(ports, 'repair-exhausted')[1].gapRequests).toEqual(gapRequests);
        // The sender's repair commits of the second send, in its page's order with the observe that read it `failed`: one
        // per served report, then the exhausting request's commit, which ends the message; none follows the settlement.
        const held = findMarked(ports, 'repair-exhausted')[1];
        const observedFailed = `alm-${carrier}-repair-exhausted-sender-observe-failed-2`;
        expect(
            ports.sender.state().events.flatMap((event) => {
                if (event.commandId === observedFailed) {
                    return ['observed failed'];
                }
                const data = isJsonRecordValue(event.payload) ? event.payload.data : undefined;
                return isJsonRecordValue(data) && data.kind === 'commit-phases' && data.origin === 'repair' && data.msgId === held.msgId
                    ? [`repair ${String(data.commitOutcome)}`]
                    : [];
            })
        ).toEqual([...gapRequests.map(() => 'repair committed'), 'observed failed']);
    });
}

for (const carrier of ['rtc', 'rtc-with-ws-fallback'] as const) {
    // The receiver connects before the sender starts, as the sender's readiness wait orders the lane.
    test(`the ${carrier} ordering-resync receiver with a recording owner reads the owner's invocation and its cursor`, async () => {
        const { sender, receiver } = findCatalogScenario({ ...toCatalogInput(carrier), recoveryOwner: 'record' }, 'ordering-resync');
        const connectId = `${receiver.recipeId}-connect`;
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));

        const connected = await ports.receiver.run(toRecipeRun(toSegment(receiver, undefined, connectId)));
        const sent = await ports.sender.run(toRecipeRun(sender));
        const received = await ports.receiver.run(toRecipeRun(toSegment(receiver, connectId, undefined)));

        for (const [role, result] of [['receiver connect', connected], ['sender', sent], ['receiver', received]] as const) {
            expect(result.ok).toEqual(true);
        }
        expect(ports.recoveryOwnerInstalled).toEqual(true);
    });
}

for (const toldSkip of [false, true]) {
    // The guard reads the receiver's own cell: a skip of the cell's track it was told and does not expect fails it.
    test(`the rtc ordering-resync receiver that records track breaks ${toldSkip ? 'fails once told a skip' : 'passes told none'}`, async () => {
        const { sender, receiver } = findCatalogScenario({ ...toCatalogInput('rtc'), trackBreakListener: 'record' }, 'ordering-resync');
        const connectId = `${receiver.recipeId}-connect`;
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));

        const connected = await ports.receiver.run(toRecipeRun(toSegment(receiver, undefined, connectId)));
        const sent = await ports.sender.run(toRecipeRun(sender));
        if (toldSkip) {
            ports.receiver.recordEvent({
                kind: 'diagnostic',
                topic: 'rallar.browser.messages.ordering_track_break',
                payload: {
                    data: {
                        orderingKey: 'alm-rtc-ordering-resync',
                        senderId: 'sender',
                        epoch: 0,
                        fromSeq: 2,
                        throughSeq: 2,
                        reason: 'gave-up',
                        carrier: 'rtc'
                    }
                }
            });
        }
        const received = await ports.receiver.run(toRecipeRun(toSegment(receiver, connectId, undefined)));

        expect([connected.ok, sent.ok, received.ok]).toEqual([true, true, !toldSkip]);
        const results = isJsonRecordValue(received.value) && Array.isArray(received.value.results) ? received.value.results : [];
        expect(
            results.filter((result) => isJsonRecordValue(result) && result.ok === false).map((result) =>
                isJsonRecordValue(result) ? result.commandId : undefined
            )
        )
            .toEqual(toldSkip ? [`${receiver.recipeId}-none-told-on-track`] : []);
    });
}

for (const carrier of ALM_CONFORMANCE_SINGLE_HOP_CARRIERS) {
    test(`the ${carrier} fenced-delivery trio delivers the member's send stamped with the group's roster`, async () => {
        const { sender, receiver, recipientB } = findCatalogScenario(toCatalogInput(carrier), 'fenced-delivery');
        assert(recipientB);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);
        writeAlmCellStartEvents(ports.recipientB, recipientB.commands);

        const results = [
            await ports.sender.run(toRecipeRun(sender)),
            await ports.receiver.run(toRecipeRun(receiver)),
            await ports.recipientB.run(toRecipeRun(recipientB))
        ];

        for (const result of results) {
            expect(result.ok).toEqual(true);
        }
        expect(findMarked(ports, 'fenced-delivery').map((message) => [message.submitted, message.rosterVersion])).toEqual([[true, 4]]);
        const [message] = findMarked(ports, 'fenced-delivery');
        assert(message.command.handleId);
        const receipt = await ports.sender.run({
            kind: 'messages.receipts',
            commandId: 'fenced-delivery-current-receipt',
            handleId: message.command.handleId
        });
        assert(receipt.ok && isJsonRecordValue(receipt.value));
        expect(receipt.value.expectedRecipientPeerIds).toEqual(['receiver-stored-session', 'recipient-b-stored-session']);
        expect(receipt.value.confirmedRecipientPeerIds).toEqual(['receiver-stored-session', 'recipient-b-stored-session']);
        expect(receipt.value.unconfirmedRecipientPeerIds).toEqual([]);
        expect(receipt.value.state).toEqual('acknowledged');
    });

    // The sender runs before recipient-b, which leaves on the cue; the receiver reads what followed. Over ws the
    // sender's read of the kept send's handle runs last, after the delivery it waits for.
    test(`the ${carrier} fenced-catch-up trio delivers the floored send once recipient-b's leave moves the roster`, async () => {
        const { sender, receiver, recipientB } = findCatalogScenario(toCatalogInput(carrier), 'fenced-catch-up');
        assert(recipientB);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);
        writeAlmCellStartEvents(ports.recipientB, recipientB.commands);
        const [senderSends, keptSendRead] = splitAtKeptSendRead(sender);

        const results = [
            await ports.sender.run(toRecipeRun(senderSends)),
            await ports.recipientB.run(toRecipeRun(recipientB)),
            await ports.receiver.run(toRecipeRun(receiver)),
            ...(keptSendRead === undefined
                ? []
                : [await ports.sender.run({ ...toRecipeRun(keptSendRead), commandId: `${keptSendRead.recipeId}-kept-send-read-run` })])
        ];

        for (const result of results) {
            expect(result.ok).toEqual(true);
        }
        expect([ports.group.snapshotVersion, ports.group.rosterVersion, [...ports.group.left]]).toEqual([8, 5, ['recipient-b']]);
        expect(findMarked(ports, 'fenced-catch-up').map((message) => [message.floor, message.submitted])).toEqual([[8, true], [undefined, true]]);
        const message = findMarked(ports, 'fenced-catch-up').find((message) => message.floor !== undefined);
        assert(message?.command.handleId);
        const receipt = await ports.sender.run({
            kind: 'messages.receipts',
            commandId: 'fenced-catch-up-current-receipt',
            handleId: message.command.handleId
        });
        assert(receipt.ok && isJsonRecordValue(receipt.value));
        if (carrier === 'ws') {
            expect(receipt.value.expectedRecipientPeerIds).toEqual(['receiver-stored-session']);
            expect(receipt.value.confirmedRecipientPeerIds).toEqual(['receiver-stored-session']);
            expect(receipt.value.unconfirmedRecipientPeerIds).toEqual([]);
            expect(receipt.value.submitted).toEqual(true);
            expect(receipt.value.state).toEqual('acknowledged');
        }
        else {
            expect(receipt.value.expectedRecipientPeerIds).toEqual(['receiver-stored-session', 'recipient-b-stored-session']);
            expect(receipt.value.confirmedRecipientPeerIds).toEqual(['receiver-stored-session']);
            expect(receipt.value.unconfirmedRecipientPeerIds).toEqual(['recipient-b-stored-session']);
            expect(receipt.value.submitted).toEqual(true);
            expect(receipt.value.state).toEqual('transport-accepted');
        }
    });

    test(`the ${carrier} fenced-catch-up receiver fails while no roster move lifts the floor`, async () => {
        const { sender, receiver } = findCatalogScenario(toCatalogInput(carrier), 'fenced-catch-up');
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);
        const floored = `${receiver.recipeId}-received-floored`;
        // The arrival never comes, so the wait is shortened to keep the absence of a delivery cheap to prove.
        const shortened = {
            ...receiver,
            commands: receiver.commands.map((command) => command.commandId === floored ? { ...command, timeoutMs: 50 } : command)
        };

        const sent = await ports.sender.run(toRecipeRun(sender));
        const received = await ports.receiver.run(toRecipeRun(shortened));

        expect([sent.ok, readFailedCommandIds(sent)]).toEqual(
            carrier === 'ws' ? [false, [`${sender.recipeId}-assert-acknowledged-1`]] : [true, []]
        );
        expect(received.ok).toEqual(false);
        expect(findMarked(ports, 'fenced-catch-up').map((message) => message.submitted)).toEqual([false, true]);
    });
    test(`the ${carrier} fenced-catch-up trio fails when recipient-b owns the group, whose only owner cannot leave`, async () => {
        const { sender, receiver, recipientB } = findCatalogScenario(toCatalogInput(carrier), 'fenced-catch-up');
        assert(recipientB);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));
        writeAlmCellStartEvents(ports.receiver, receiver.commands);
        writeAlmCellStartEvents(ports.recipientB, recipientB.commands);
        ports.group.owner = 'recipient-b';
        const floored = `${receiver.recipeId}-received-floored`;
        // The arrival never comes, so the wait is shortened to keep the absence of a delivery cheap to prove.
        const shortened = {
            ...receiver,
            commands: receiver.commands.map((command) => command.commandId === floored ? { ...command, timeoutMs: 50 } : command)
        };

        const sent = await ports.sender.run(toRecipeRun(sender));
        const mover = await ports.recipientB.run(toRecipeRun(recipientB));
        const received = await ports.receiver.run(toRecipeRun(shortened));

        expect([sent.ok, readFailedCommandIds(sent)]).toEqual(
            carrier === 'ws' ? [false, [`${sender.recipeId}-assert-acknowledged-1`]] : [true, []]
        );
        expect(mover.ok).toEqual(false);
        expect(received.ok).toEqual(false);
        expect([ports.group.snapshotVersion, ports.group.rosterVersion, [...ports.group.left]]).toEqual([7, 4, []]);
    });
}

test('the ws fenced-rejection trio reads the trusted server\'s membership-fenced rejection and delivers nothing', async () => {
    const { sender, receiver, recipientB } = findCatalogScenario(toCatalogInput('ws'), 'fenced-rejection');
    assert(recipientB);
    const ports = new AlmReloadPorts(true, createFixtureParticipants(true));

    const results = [
        await ports.sender.run(toRecipeRun(sender)),
        await ports.receiver.run(toRecipeRun(receiver)),
        await ports.recipientB.run(toRecipeRun(recipientB))
    ];

    for (const result of results) {
        expect(result.ok).toEqual(true);
    }
    expect(findMarked(ports, 'fenced-rejection').map((message) => [message.state, message.submitted, message.relayRejection])).toEqual([['rejected', false, {
        relay: 'trusted-server',
        reason: 'membership-fenced'
    }]]);
});

for (const carrier of ['rtc', 'rtc-with-ws-fallback'] as const) {
    test(`the ${carrier} left-sender-own-refusal trio reads both sends refused at their origin and delivers nothing`, async () => {
        const { sender, receiver, recipientB } = findCatalogScenario(toCatalogInput(carrier), 'left-sender-own-refusal');
        assert(recipientB);
        const ports = new AlmReloadPorts(true, createFixtureParticipants(true));

        const results = [
            await ports.sender.run(toRecipeRun(sender)),
            await ports.receiver.run(toRecipeRun(receiver)),
            await ports.recipientB.run(toRecipeRun(recipientB))
        ];

        for (const result of results) {
            expect(result.ok).toEqual(true);
        }
        expect([...ports.group.left]).toEqual(['sender']);
        expect(findMarked(ports, 'left-sender-own-refusal').map((message) => [message.state, message.submitted, message.failure]))
            .toEqual([
                ['rejected', false, { kind: 'refused', reason: 'unauthorized' }],
                ['rejected', false, { kind: 'refused', reason: 'unauthorized' }]
            ]);
    });
}

/** The sender's recipe before its read of the kept send's handle, and that read with what follows it, if it has one. */
function splitAtKeptSendRead(sender: RallarBlackBoxTestRecipe): readonly [RallarBlackBoxTestRecipe, RallarBlackBoxTestRecipe | undefined] {
    const read = sender.commands.findIndex((command) => command.commandId === `${sender.recipeId}-observe-acknowledged-1`);
    return read < 0
        ? [sender, undefined]
        : [{ ...sender, commands: sender.commands.slice(0, read) }, { ...sender, commands: sender.commands.slice(read) }];
}

/** The commands a recipe run reports failed, in run order. */
function readFailedCommandIds(run: RallarBlackBoxTestResult): readonly string[] {
    assert(isJsonRecordValue(run.value) && Array.isArray(run.value.results));
    return run.value.results.flatMap((entry) => isJsonRecordValue(entry) && entry.ok === false && typeof entry.commandId === 'string' ? [entry.commandId] : []);
}

function toRecipeRun(recipe: RallarBlackBoxTestRecipe): RallarBlackBoxTestCommand {
    return { kind: 'recipe.run', commandId: `${recipe.recipeId}-run`, recipe };
}

test('a dropped RTC leg followed by WS delivery confirms logical recipients without an RTC hop', async () => {
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    const sent = await ports.sender.run({
        kind: 'messages.send',
        commandId: 'fallback-current-send',
        handleId: 'fallback-current',
        carrier: 'rtc-with-ws-fallback',
        typeId: 'fixture.fallback',
        payload: { marker: 'fallback-within-deadline' },
        ack: 'receiver'
    });
    assert(sent.ok);
    const receipt = await ports.sender.run({
        kind: 'messages.receipts',
        commandId: 'fallback-current-receipt',
        handleId: 'fallback-current'
    });
    assert(receipt.ok && isJsonRecordValue(receipt.value));
    expect(receipt.value.attemptCarriers).toEqual(['rtc', 'ws']);
    expect(receipt.value.attemptOutcomes).toEqual(['not-ready', 'sent']);
    expect(receipt.value.confirmedRecipientPeerIds).toEqual(['receiver-stored-session']);
    expect(receipt.value.state).toEqual('acknowledged');
    expect(receipt.value.confirmedHopPeerIds).toEqual([]);
    expect(receipt.value.unconfirmedHopPeerIds).toEqual([]);
});

test('cancelled held fallback retains its terminal evidence through repeated receipt reads', async () => {
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    const held = await ports.sender.run({
        kind: 'fault.inject',
        commandId: 'cancel-held-fault',
        faultId: 'cancel-held-fault',
        carrier: 'rtc',
        match: { typeId: 'fixture.cancel' },
        action: 'drop',
        remaining: 'until-cleared'
    });
    assert(held.ok);
    const sent = await ports.sender.run({
        kind: 'messages.send',
        commandId: 'cancel-held-send',
        handleId: 'cancel-held',
        carrier: 'rtc-with-ws-fallback',
        typeId: 'fixture.cancel',
        payload: { marker: 'held-cancellation' },
        ack: 'receiver'
    });
    assert(sent.ok);
    const cancelled = await ports.sender.run({ kind: 'messages.cancel', commandId: 'cancel-held-command', handleId: 'cancel-held' });
    assert(cancelled.ok);
    for (let index = 0; index < 3; index += 1) {
        const receipt = await ports.sender.run({
            kind: 'messages.receipts',
            commandId: `cancel-held-receipt-${index}`,
            handleId: 'cancel-held'
        });
        assert(receipt.ok && isJsonRecordValue(receipt.value));
        expect(receipt.value.state).toEqual('cancelled');
        expect(receipt.value.submitted).toEqual(false);
        expect(receipt.value.carrierFallback).toEqual(undefined);
        expect(receipt.value.attemptCarriers).toEqual([]);
        expect(receipt.value.confirmedRecipientPeerIds).toEqual([]);
    }
});

test('requesting expiry preserves a future-TTL acknowledged terminal message', async () => {
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    assert(
        (await ports.sender.run({
            kind: 'messages.send',
            commandId: 'terminal-send',
            handleId: 'terminal',
            carrier: 'ws',
            typeId: 'fixture.terminal',
            payload: {},
            ack: 'receiver',
            ttlMs: 60_000
        })).ok
    );
    const observed = await ports.sender.run({
        kind: 'messages.observe',
        commandId: 'terminal-observe',
        handleId: 'terminal',
        state: ['expired'],
        timeoutMs: 1
    });
    assert(observed.ok && isJsonRecordValue(observed.value));
    expect(observed.value.state).toEqual('acknowledged');
    expect(observed.value.confirmedRecipientPeerIds).toEqual(['receiver-stored-session']);
    expect(ports.now).toEqual(1_000);
});

test('an expiry wait times out on a live future deadline and later observes elapsed admission time', async () => {
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    assert(
        (await ports.sender.run({
            kind: 'fault.inject',
            commandId: 'live-hold',
            faultId: 'live-hold',
            carrier: 'rtc',
            match: { typeId: 'fixture.live' },
            action: 'drop',
            remaining: 'until-cleared'
        })).ok
    );
    assert(
        (await ports.sender.run({
            kind: 'messages.send',
            commandId: 'live-send',
            handleId: 'live',
            carrier: 'rtc',
            typeId: 'fixture.live',
            payload: {},
            ack: 'receiver',
            ttlMs: 60_000
        })).ok
    );
    const premature = await ports.sender.run({
        kind: 'messages.observe',
        commandId: 'live-premature',
        handleId: 'live',
        state: ['expired'],
        timeoutMs: 1
    });
    expect(premature.ok).toEqual(false);
    expect(ports.messages[0].state).toEqual('accepted');
    expect(ports.now).toEqual(1_001);
    assert(
        (await ports.sender.run({ kind: 'wait', commandId: 'live-clock', match: { topic: 'unexpected-clock-event' }, absent: true, timeoutMs: 59_999 })).ok
    );
    const elapsed = await ports.sender.run({
        kind: 'messages.receipts',
        commandId: 'live-elapsed',
        handleId: 'live'
    });
    assert(elapsed.ok && isJsonRecordValue(elapsed.value));
    expect(elapsed.value.state).toEqual('expired');
    expect(elapsed.value.failure).toEqual({ kind: 'expired' });
    expect(elapsed.value.submitted).toEqual(false);
});

test('an observation waits only to the actual held message deadline', async () => {
    const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
    assert(
        (await ports.sender.run({
            kind: 'fault.inject',
            commandId: 'expiry-hold',
            faultId: 'expiry-hold',
            carrier: 'rtc',
            match: { typeId: 'fixture.expiry' },
            action: 'drop',
            remaining: 'until-cleared'
        })).ok
    );
    assert(
        (await ports.sender.run({
            kind: 'messages.send',
            commandId: 'expiry-send',
            handleId: 'expiry',
            carrier: 'rtc',
            typeId: 'fixture.expiry',
            payload: {},
            ack: 'receiver',
            ttlMs: 50
        })).ok
    );
    const observed = await ports.sender.run({
        kind: 'messages.observe',
        commandId: 'expiry-observe',
        handleId: 'expiry',
        state: ['expired'],
        timeoutMs: 100
    });
    assert(observed.ok && isJsonRecordValue(observed.value));
    expect(observed.value.state).toEqual('expired');
    expect(observed.value.failure).toEqual({ kind: 'expired' });
    expect(observed.durationMs).toEqual(50);
    expect(ports.now).toEqual(1_050);
});

for (const retirement of ['cancelled', 'deadline'] as const) {
    test(`a ${retirement} persistent held original is neither claimed nor redelivered after replacement and reconnect`, async () => {
        const ports = new AlmReloadPorts(true, createFixtureParticipants(false));
        assert(
            (await ports.sender.run({
                kind: 'fault.inject',
                commandId: 'retired-hold',
                faultId: 'retired-hold',
                carrier: 'rtc',
                match: { typeId: 'fixture.retired' },
                action: 'drop',
                remaining: 'until-cleared'
            })).ok
        );
        assert(
            (await ports.sender.run({
                kind: 'messages.send',
                commandId: 'retired-send',
                handleId: 'retired',
                carrier: 'rtc',
                typeId: 'fixture.retired',
                payload: { marker: 'delivery-reload' },
                ack: 'receiver',
                durability: 'local-outbox',
                ttlMs: 50
            })).ok
        );
        if (retirement === 'cancelled') {
            assert((await ports.sender.run({ kind: 'messages.cancel', commandId: 'retired-cancel', handleId: 'retired' })).ok);
        }
        assert(
            (await ports.sender.run({ kind: 'wait', commandId: 'retired-clock', match: { topic: 'unexpected-clock-event' }, absent: true, timeoutMs: 50 }))
                .ok
        );
        ports.replaceSenderDocument();
        assert((await ports.sender.run({ kind: 'rtc.connect', commandId: 'retired-connect' })).ok);
        const [message] = ports.messages;
        expect(message.state).toEqual(retirement === 'cancelled' ? 'cancelled' : 'expired');
        expect(message.submitted).toEqual(false);
        expect(message.deliveredRecipientRoles).toEqual([]);
        const recoveries = ports.sender.state().events.filter((event) => event.topic === 'rallar.browser.alm.storage');
        expect(recoveries.length).toEqual(6);
        for (const event of recoveries) {
            assert(isJsonRecordValue(event.payload) && isJsonRecordValue(event.payload.data));
            assert(isJsonRecordValue(event.payload.data.outcome));
            expect(event.payload.data.outcome.claimed).toEqual(0);
            expect(event.payload.data.outcome.expired).toEqual(
                retirement === 'deadline' && event.payload.data.storeId === 'browser-rtc-overlay:sender-stored-session' ? 1 : 0
            );
        }
        const received = await ports.receiver.run({
            kind: 'messages.received',
            commandId: 'retired-received',
            typeId: 'fixture.retired',
            count: 1,
            absent: true,
            windowMs: 1
        });
        assert(received.ok && isJsonRecordValue(received.value));
        expect(received.value.observed).toEqual(0);
    });
}

function createFixtureParticipants(recipientB: boolean): readonly AlmReloadParticipant[] {
    const participants: readonly AlmReloadParticipant[] = [
        { role: 'sender', sessionId: 'sender-stored-session', principalId: 'sender-principal' },
        { role: 'receiver', sessionId: 'receiver-stored-session', principalId: 'receiver-principal' }
    ];
    return recipientB
        ? [...participants, { role: 'recipient-b', sessionId: 'recipient-b-stored-session', principalId: 'recipient-b-principal' }]
        : participants;
}
