import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    decodeBarrierArrival,
    decodeBarrierResolution,
    decodeControlBarrierEnvelope,
    RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC,
    toBarrierArrivedEvent,
    toBarrierResolvedEvent,
    type ControlBarrierResolution
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import {
    RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
    toControlEventEnvelope,
    type ControlEventEnvelope
} from '@shared-test/rallar-bb-test/control-protocol.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { LayoutObservation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';
import type { RallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { createAlmConformance3AgentEntry } from '../../rallar-black-box/src/hetzner/hetzner-alm-manifest-entries.ts';
import { ControlAgentSockets } from '../src/control-agent-sockets.ts';
import { createRallarBlackBoxControlService, type RallarBlackBoxControlService } from '../src/control-service.ts';
import {
    assertRight,
    toCommandResultEnvelope,
    toControlServiceInput,
    toDistributedManifest,
    toFleetIdentity,
    toRegisterEnvelope
} from './support/control-service-test-fixtures.ts';
import { takeAgentDispatchableCommands } from './support/take-agent-dispatchable-commands.ts';

interface BarrierClock {
    now: number;
}

interface ArrivalInput {
    readonly agentId: string;
    readonly terminal?: true;
    readonly runId?: string;
    readonly barrierId?: string;
    readonly timeoutMs?: number;
    readonly participants?: readonly string[];
}

const BARRIER_ID = 'alm-ws-delivery-baseline-armed';

function toOpenLayout(agentId: string, peer: string, version: number): LayoutObservation {
    return {
        agentId,
        state: 'open',
        desiredPeerIds: [peer],
        readyPeerIds: [peer],
        acceptedLayoutIdentity: { groupRevision: 4, presenceRevision: 1, version, state: 'active' }
    };
}

function toLayoutArrival(agentId: string, barrierId: string, layout: LayoutObservation): ControlEventEnvelope {
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    runtime.recordEvent(toBarrierArrivedEvent({ kind: 'barrier', commandId: 'send', barrierId, timeoutMs: 5000 }, layout));
    const event = runtime.state().events.at(-1);
    assert(event);
    return toControlEventEnvelope(event, 'run-1', agentId);
}

/** The event an agent control client forwards when its runtime reaches a barrier. */
function toArrival(input: ArrivalInput): ControlEventEnvelope {
    const barrierId = input.barrierId ?? BARRIER_ID;
    const commandId = `${barrierId}-${input.agentId}`;
    return {
        kind: 'event',
        protocolVersion: RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
        runId: input.runId ?? 'run-1',
        agentId: input.agentId,
        atEpochMs: 1_000,
        eventId: commandId,
        commandId,
        payload: {
            eventId: commandId,
            kind: 'event',
            topic: RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC,
            atEpochMs: 1_000,
            commandId,
            severity: 'info',
            payload: {
                barrierId,
                timeoutMs: input.timeoutMs ?? 5_000,
                ...(input.terminal ? { terminal: true } : {}),
                ...(input.participants === undefined ? {} : { participants: input.participants })
            }
        }
    };
}

function acknowledgeDispatched(service: RallarBlackBoxControlService, runId: string, agentIds: readonly string[]): void {
    for (const agentId of agentIds) {
        for (const command of takeAgentDispatchableCommands(service, runId, agentId)) {
            service.receiveClientEnvelope(toCommandResultEnvelope({ runId, agentId, command, ok: true }));
        }
    }
}

/** Two selected agents, staged, acknowledged and started: the barrier reads its participants from the start links. */
function toRunningTwoAgentRun(clock: BarrierClock): RallarBlackBoxControlService {
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => clock.now }));
    for (const agentId of ['agent-1', 'agent-2']) {
        service.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId }));
    }
    assertRight(service.createDistributedRun(toDistributedManifest()));
    assertRight(service.stageDistributedRun('dist-1'));
    acknowledgeDispatched(service, 'run-1', ['agent-1', 'agent-2']);
    assertRight(service.startDistributedRun('dist-1'));
    return service;
}

function toResolutions(service: RallarBlackBoxControlService, runId: string, agentId: string) {
    return service.takeBarrierResolutions(runId, agentId).map((envelope) => envelope.resolution);
}

/** Stands in for the control socket: forwards each arrival, then hands every agent the resolutions due to it. */
function bridgeBarrierEvents(
    service: RallarBlackBoxControlService,
    agents: readonly Readonly<{ agentId: string; runtime: RallarBlackBoxTestRuntime; }>[]
): () => void {
    const forwarded = new Set<string>();
    const deliver = (): void => {
        for (const { agentId, runtime } of agents) {
            for (const envelope of service.takeBarrierResolutions('run-1', agentId)) {
                runtime.recordEvent(toBarrierResolvedEvent(envelope));
            }
        }
    };
    const unsubscribes = agents.map(({ agentId, runtime }) =>
        runtime.subscribe((state) => {
            for (const event of state.events) {
                const key = `${agentId}:${event.eventId}`;
                if (event.topic === RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC && !forwarded.has(key)) {
                    forwarded.add(key);
                    service.receiveClientEnvelope(toControlEventEnvelope(event, 'run-1', agentId));
                    deliver();
                }
            }
        })
    );
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}

test('a recipe barrier releases every started agent once each arrived, once per connection', () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1' }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);

    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2' }));
    const released: ControlBarrierResolution = { outcome: 'released', arrivedAgentIds: ['agent-1', 'agent-2'] };
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([released]);
    expect(toResolutions(service, 'run-1', 'agent-2')).toEqual([released]);
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);

    service.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId: 'agent-1' }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([released]);
});

test('both mixed RTC barriers wait for the hundredth browser and release one common roster', () => {
    const fleet = computeMixedFleet('50', '50');
    assert(fleet);
    const agents = [...fleet.roster.github, ...fleet.roster.cloudflare];
    const runId = 'run-1';
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 10_000 }));
    for (const agentId of agents) {
        service.receiveClientEnvelope(toRegisterEnvelope({ runId, agentId, identity: toFleetIdentity(agentId) }));
    }
    const manifest = toDistributedManifest({
        targetPolicy: { mode: 'all-online-group-members', expectedParticipantCount: 100 },
        barrier: { enabled: true, timeoutMs: 60_000 }
    });
    assertRight(service.createDistributedRun(manifest));
    assertRight(service.stageDistributedRun('dist-1'));
    acknowledgeDispatched(service, runId, agents);
    acknowledgeDispatched(service, runId, agents);
    assertRight(service.startDistributedRun('dist-1'));

    const connected = agents.map((agentId) => toArrival({ agentId, barrierId: 'mixed-connected' }));
    const layouts = agents.map((agentId, index) => {
        const peers = [agents[(index + 99) % 100], agents[(index + 1) % 100]];
        const layout = { ...toOpenLayout(agentId, peers[0], 8), desiredPeerIds: peers, readyPeerIds: peers };
        return toLayoutArrival(agentId, 'mixed-layout-1', layout);
    });
    const released: ControlBarrierResolution = { outcome: 'released', arrivedAgentIds: agents };
    for (const [arrivals, resolution] of [[connected, released], [layouts, { ...released, layoutStatus: 'ready' }]] as const) {
        for (const arrival of arrivals.slice(0, -1)) {
            service.receiveClientEnvelope(arrival);
        }
        expect(toResolutions(service, runId, 'github-01')).toEqual([]);
        const last = arrivals.at(-1);
        assert(last?.agentId === 'cloudflare-100');
        service.receiveClientEnvelope(last);
        for (const agentId of agents) {
            const [frame] = service.takeBarrierResolutions(runId, agentId);
            const received = decodeControlBarrierEnvelope(JSON.stringify(frame), { runId, agentId });
            expect(received.right?.resolution).toEqual(resolution);
        }
    }
});

test('layout rounds collect distinct session observations from every started agent and return one verdict over the wire', () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const first = toOpenLayout('session-a', 'session-b', 8);
    const second = toOpenLayout('session-b', 'session-a', 8);
    const rounds = [
        ['skew', toOpenLayout('session-b', 'session-a', 7), 'diverged'],
        ['waiting', { ...second, readyPeerIds: [] }, 'incomplete'],
        ['duplicate', first, 'incomplete'],
        ['converged', second, 'ready']
    ] as const;
    for (const [barrierId, layout, layoutStatus] of rounds) {
        service.receiveClientEnvelope(toLayoutArrival('agent-1', barrierId, first));
        service.receiveClientEnvelope(toLayoutArrival('agent-1', barrierId, second));
        expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);
        service.receiveClientEnvelope(toLayoutArrival('agent-2', barrierId, layout));
        for (const agentId of ['agent-1', 'agent-2']) {
            const [frame] = service.takeBarrierResolutions('run-1', agentId);
            const received = decodeControlBarrierEnvelope(JSON.stringify(frame), { runId: 'run-1', agentId });
            expect(received.right?.resolution).toEqual({
                outcome: 'released',
                arrivedAgentIds: ['agent-1', 'agent-2'],
                layoutStatus
            });
        }
    }
});

test.each(['failed', 'disconnected'])('an arrived session cannot authorize sends after its agent %s', (loss) => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const [start] = takeAgentDispatchableCommands(service, 'run-1', 'agent-1');
    assert(start?.command.kind === 'recipe.run');
    service.receiveClientEnvelope(toLayoutArrival('agent-1', BARRIER_ID, toOpenLayout('session-a', 'session-b', 8)));
    if (loss === 'failed') {
        service.receiveClientEnvelope(toCommandResultEnvelope({ runId: 'run-1', agentId: 'agent-1', command: start, ok: false }));
    }
    else {
        service.markAgentDisconnected('run-1', 'agent-1');
    }
    service.receiveClientEnvelope(toLayoutArrival('agent-2', BARRIER_ID, toOpenLayout('session-b', 'session-a', 8)));
    expect(toResolutions(service, 'run-1', 'agent-2')).toMatchObject([{ outcome: 'failed', reason: 'participant-failed' }]);
});

test('a late final observation before the next sweep cannot make an expired round ready', () => {
    const clock = { now: 10_000 };
    const service = toRunningTwoAgentRun(clock);
    service.receiveClientEnvelope(toLayoutArrival('agent-1', BARRIER_ID, toOpenLayout('session-a', 'session-b', 8)));
    clock.now += 5_000;
    service.receiveClientEnvelope(toLayoutArrival('agent-2', BARRIER_ID, toOpenLayout('session-b', 'session-a', 8)));
    expect(toResolutions(service, 'run-1', 'agent-2')).toMatchObject([{ outcome: 'failed', reason: 'timed-out' }]);
});

test('an ordinary arrival cannot complete a layout round in either arrival order', () => {
    for (const first of [true, false]) {
        const service = toRunningTwoAgentRun({ now: 10_000 });
        const layout = toLayoutArrival('agent-1', BARRIER_ID, toOpenLayout('session-a', 'session-b', 8));
        const plain = toArrival({ agentId: 'agent-2' });
        service.receiveClientEnvelope(first ? layout : plain);
        service.receiveClientEnvelope(first ? plain : layout);
        expect(toResolutions(service, 'run-1', 'agent-1')).toMatchObject([
            { outcome: 'failed', reason: 'conflicting-arrival' }
        ]);
    }
});

test('layout evidence cannot be downgraded to an ordinary or role-scoped barrier', () => {
    const layout = toOpenLayout('a', 'b', 8);
    const arrival = { barrierId: BARRIER_ID, timeoutMs: 1000, layout };
    for (
        const payload of [
            { ...arrival, participants: ['sender'] },
            { ...arrival, layout: null },
            { ...arrival, layout: { ...layout, acceptedLayoutIdentity: { version: 8 } } },
            { ...arrival, layout: { ...layout, readyPeerIds: [2] } }
        ]
    ) {
        expect(decodeBarrierArrival({ topic: RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC, payload }).left).toBeDefined();
    }
    expect(decodeBarrierResolution({ outcome: 'released', arrivedAgentIds: ['agent-1'], layoutStatus: 'ok' }).left).toBeDefined();
});

test('a recipe barrier fails timed-out for the arrived agents, and a late participant hears the same verdict', () => {
    const clock = { now: 10_000 };
    const service = toRunningTwoAgentRun(clock);
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1', timeoutMs: 5_000 }));
    clock.now = 14_999;
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);

    clock.now = 15_000;
    const failed: ControlBarrierResolution = { outcome: 'failed', reason: 'timed-out', arrivedAgentIds: ['agent-1'], missingAgentIds: ['agent-2'] };
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([failed]);
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2', timeoutMs: 5_000 }));
    expect(toResolutions(service, 'run-1', 'agent-2')).toEqual([failed]);
});

test('a recipe barrier fails at once when a participant that has not arrived failed its run', () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1' }));
    const [start] = takeAgentDispatchableCommands(service, 'run-1', 'agent-2');
    assert(start?.command.kind === 'recipe.run');
    service.receiveClientEnvelope(toCommandResultEnvelope({ runId: 'run-1', agentId: 'agent-2', command: start, ok: false }));

    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([
        { outcome: 'failed', reason: 'participant-failed', arrivedAgentIds: ['agent-1'], missingAgentIds: ['agent-2'] }
    ]);
});

test('an outsider at the barrier, or arrivals that disagree, fail it for everyone who arrived', () => {
    const outsider = toRunningTwoAgentRun({ now: 10_000 });
    outsider.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId: 'agent-3' }));
    outsider.receiveClientEnvelope(toArrival({ agentId: 'agent-1' }));
    outsider.receiveClientEnvelope(toArrival({ agentId: 'agent-3' }));
    const notParticipant: ControlBarrierResolution = {
        outcome: 'failed',
        reason: 'not-a-participant',
        arrivedAgentIds: ['agent-1', 'agent-3'],
        missingAgentIds: ['agent-2']
    };
    expect(toResolutions(outsider, 'run-1', 'agent-1')).toEqual([notParticipant]);
    expect(toResolutions(outsider, 'run-1', 'agent-3')).toEqual([notParticipant]);

    const conflicting = toRunningTwoAgentRun({ now: 10_000 });
    conflicting.receiveClientEnvelope(toArrival({ agentId: 'agent-1', timeoutMs: 5_000 }));
    conflicting.receiveClientEnvelope(toArrival({ agentId: 'agent-2', timeoutMs: 6_000 }));
    expect(toResolutions(conflicting, 'run-1', 'agent-2')).toEqual([
        { outcome: 'failed', reason: 'conflicting-arrival', arrivedAgentIds: ['agent-1', 'agent-2'], missingAgentIds: [] }
    ]);
});

test('an outsider or a disagreeing arrival after the verdict fails typed on its own, never passes', () => {
    const released = toRunningTwoAgentRun({ now: 10_000 });
    released.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId: 'agent-3' }));
    released.receiveClientEnvelope(toArrival({ agentId: 'agent-1' }));
    released.receiveClientEnvelope(toArrival({ agentId: 'agent-2' }));
    expect(toResolutions(released, 'run-1', 'agent-1')).toEqual([
        { outcome: 'released', arrivedAgentIds: ['agent-1', 'agent-2'] }
    ]);

    released.receiveClientEnvelope(toArrival({ agentId: 'agent-3' }));
    expect(toResolutions(released, 'run-1', 'agent-3')).toEqual([
        {
            outcome: 'failed',
            reason: 'not-a-participant',
            arrivedAgentIds: ['agent-1', 'agent-2', 'agent-3'],
            missingAgentIds: []
        }
    ]);
    expect(toResolutions(released, 'run-1', 'agent-1')).toEqual([]);

    const clock = { now: 10_000 };
    const timedOut = toRunningTwoAgentRun(clock);
    timedOut.receiveClientEnvelope(toArrival({ agentId: 'agent-1', timeoutMs: 5_000 }));
    clock.now = 15_000;
    expect(toResolutions(timedOut, 'run-1', 'agent-1').map((resolution) => resolution.outcome)).toEqual(['failed']);
    timedOut.receiveClientEnvelope(toArrival({ agentId: 'agent-2', timeoutMs: 6_000 }));
    expect(toResolutions(timedOut, 'run-1', 'agent-2')).toEqual([
        { outcome: 'failed', reason: 'conflicting-arrival', arrivedAgentIds: ['agent-1', 'agent-2'], missingAgentIds: [] }
    ]);
});

test('two barriers open at once resolve independently', () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const armed = 'alm-ws-delivery-baseline-armed';
    const nextStart = 'alm-ws-delivery-reload-start';
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1', barrierId: armed }));
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2', barrierId: nextStart }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);
    expect(toResolutions(service, 'run-1', 'agent-2')).toEqual([]);

    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2', barrierId: armed }));
    const takeIds = (agentId: string) => service.takeBarrierResolutions('run-1', agentId).map((envelope) => [envelope.barrierId, envelope.resolution.outcome]);
    expect(takeIds('agent-1')).toEqual([[armed, 'released']]);
    expect(takeIds('agent-2')).toEqual([[armed, 'released']]);

    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1', barrierId: nextStart }));
    expect(takeIds('agent-1')).toEqual([[nextStart, 'released']]);
    expect(takeIds('agent-2')).toEqual([[nextStart, 'released']]);
});

test('a recipe barrier outside a started distributed run fails at once', () => {
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 10_000 }));
    service.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-9', agentId: 'agent-1' }));
    service.receiveClientEnvelope(toArrival({ runId: 'run-9', agentId: 'agent-1' }));

    expect(toResolutions(service, 'run-9', 'agent-1')).toEqual([
        { outcome: 'failed', reason: 'no-distributed-run', arrivedAgentIds: ['agent-1'], missingAgentIds: [] }
    ]);
});

test('named participant roles resolve through the start links of the distributed run', () => {
    const manifest: RallarBlackBoxDistributedRunManifest = createAlmConformance3AgentEntry().manifest;
    const runId = manifest.controlRunId;
    const agents = ['controller-01', 'controller-02', 'controller-03'];
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 10_000 }));
    agents.forEach((agentId) =>
        service.receiveClientEnvelope(
            toRegisterEnvelope({ runId, agentId, identity: toFleetIdentity(agentId, manifest.group) })
        )
    );
    assertRight(service.createDistributedRun(manifest));
    assertRight(service.stageDistributedRun(manifest.distributedRunId));
    acknowledgeDispatched(service, runId, agents);
    acknowledgeDispatched(service, runId, agents);
    const started = assertRight(service.startDistributedRun(manifest.distributedRunId));
    const agentOf = (role: string): string => started.commandLinks.find((link) => link.phase === 'start' && link.role === role)!.agentId;
    const participants = ['sender', 'recipient-b'];

    service.receiveClientEnvelope(toArrival({ runId, agentId: agentOf('sender'), participants }));
    service.receiveClientEnvelope(toArrival({ runId, agentId: agentOf('recipient-b'), participants }));
    expect(toResolutions(service, runId, agentOf('recipient-b'))).toEqual([
        { outcome: 'released', arrivedAgentIds: [agentOf('sender'), agentOf('recipient-b')] }
    ]);

    service.receiveClientEnvelope(
        toArrival({ runId, agentId: agentOf('receiver'), barrierId: 'observer-armed', participants: ['observer'] })
    );
    expect(toResolutions(service, runId, agentOf('receiver'))).toEqual([
        { outcome: 'failed', reason: 'unknown-participant-role', arrivedAgentIds: [agentOf('receiver')], missingAgentIds: [] }
    ]);
});

test('a barrier resolves for agents whose arrivals come from plain roots once a run with trivial start roots has started', () => {
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 10_000 }));
    const roles = { sender: 'agent-1', receiver: 'agent-2' };
    for (const agentId of Object.values(roles)) {
        service.receiveClientEnvelope(toRegisterEnvelope({ runId: 'run-1', agentId, identity: toFleetIdentity(agentId) }));
    }
    const healthRecipe = toDistributedManifest().recipes[0]!;
    assertRight(service.createDistributedRun(toDistributedManifest({
        recipes: Object.keys(roles).map((role) => ({ ...healthRecipe, recipeId: `gate-${role}`, role })),
        roleAssignments: Object.entries(roles).map(([role, agentId]) => ({ role, agentId, recipeIds: [], variables: {} }))
    })));
    assertRight(service.startDistributedRun('dist-1'));
    acknowledgeDispatched(service, 'run-1', Object.values(roles));
    for (const agentId of Object.values(roles)) {
        assertRight(service.enqueueCommand({
            runId: 'run-1',
            agentId,
            commandId: `cell-${agentId}`,
            command: { kind: 'recipe.run', recipe: { schemaVersion: 1, recipeId: 'cell', commands: [{ kind: 'health', commandId: 'cell-health' }] } }
        }));
    }

    const participants = ['sender', 'receiver'];
    service.receiveClientEnvelope(toArrival({ agentId: roles.sender, participants }));
    expect(toResolutions(service, 'run-1', roles.sender)).toEqual([]);
    service.receiveClientEnvelope(toArrival({ agentId: roles.receiver, participants }));
    const released: ControlBarrierResolution = { outcome: 'released', arrivedAgentIds: [roles.sender, roles.receiver] };
    expect(toResolutions(service, 'run-1', roles.sender)).toEqual([released]);
    expect(toResolutions(service, 'run-1', roles.receiver)).toEqual([released]);
});

test('the agent socket carries a due barrier resolution beside its commands', () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const sockets = new ControlAgentSockets(service);
    const sent: string[] = [];
    sockets.register(
        { readyState: 1, send: (text) => sent.push(text), close: () => undefined },
        { runId: 'run-1', agentId: 'agent-1' }
    );
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1' }));
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2' }));

    sockets.sendDispatchableCommands({ runId: 'run-1', agentId: 'agent-1' });

    const frames = sent.map((text) => decodeControlBarrierEnvelope(text, { runId: 'run-1', agentId: 'agent-1' }));
    expect(frames.flatMap((frame) => frame.right === undefined ? [] : [frame.right.barrierId])).toEqual([BARRIER_ID]);
});

test('a terminal barrier must agree on its purpose and cannot end a later run on the same agents', () => {
    const clock = { now: 10000 };
    const service = toRunningTwoAgentRun(clock);
    const agents = ['agent-1', 'agent-2'];
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1', barrierId: 'conflict', terminal: true }));
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2', barrierId: 'conflict' }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toMatchObject([{ reason: 'conflicting-arrival' }]);
    expect(toResolutions(service, 'run-1', 'agent-2')).toMatchObject([{ reason: 'conflicting-arrival' }]);
    for (const agentId of agents) {
        service.receiveClientEnvelope(toArrival({ agentId, barrierId: 'outcomes', terminal: true }));
    }
    for (const agentId of agents) {
        expect(toResolutions(service, 'run-1', agentId)).toMatchObject([{ outcome: 'released' }]);
    }
    acknowledgeDispatched(service, 'run-1', agents);
    clock.now++;
    assertRight(service.createDistributedRun(toDistributedManifest({ distributedRunId: 'dist-2' })));
    assertRight(service.stageDistributedRun('dist-2'));
    acknowledgeDispatched(service, 'run-1', agents);
    assertRight(service.startDistributedRun('dist-2'));
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-1', barrierId: 'second' }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toEqual([]);
    service.receiveClientEnvelope(toArrival({ agentId: 'agent-2', barrierId: 'second' }));
    expect(toResolutions(service, 'run-1', 'agent-1')).toMatchObject([{ outcome: 'released' }]);
});

test.each([true, false])('a failed participant unblocks a prerequisite and collects both outcomes, failed first %p', async (failedFirst) => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const failed = createDefaultRallarBlackBoxTestRuntime();
    const waiting = createDefaultRallarBlackBoxTestRuntime();
    const stop = bridgeBarrierEvents(service, [{ agentId: 'agent-1', runtime: failed }, { agentId: 'agent-2', runtime: waiting }]);
    const run = (runtime: RallarBlackBoxTestRuntime, expected: number) =>
        runtime.run({
            kind: 'recipe.run',
            recipe: {
                schemaVersion: 1,
                recipeId: 'race',
                commands: [
                    { kind: 'assert', commandId: 'connect', source: 'state.commandHistory.length', operator: 'gte', expected },
                    { kind: 'barrier', commandId: 'connected', barrierId: 'connected', timeoutMs: 600 },
                    { kind: 'barrier', commandId: 'outcomes', barrierId: 'outcomes', timeoutMs: 200, runOnFailure: true }
                ]
            }
        });
    try {
        const arrived = Promise.withResolvers<void>();
        const unsubscribe = (failedFirst ? failed : waiting).subscribe((state) => {
            if (state.events.some((event) => event.topic === RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC)) {
                arrived.resolve();
            }
        });
        const first = failedFirst ? run(failed, 100) : run(waiting, 0);
        await arrived.promise;
        unsubscribe();
        const second = failedFirst ? run(waiting, 0) : run(failed, 100);
        await Promise.all([first, second]);
        expect(waiting.state().resultCache.connected?.error?.details).toMatchObject({ reason: 'participant-failed' });
        for (const runtime of [failed, waiting]) {
            expect(runtime.state().resultCache.outcomes).toMatchObject({ ok: true });
        }
    }
    finally {
        stop();
    }
});

test('two real runtimes pass one recipe barrier through the control service', async () => {
    const service = toRunningTwoAgentRun({ now: 10_000 });
    const agents = ['agent-1', 'agent-2'].map((agentId) => ({ agentId, runtime: createDefaultRallarBlackBoxTestRuntime() }));
    const stop = bridgeBarrierEvents(service, agents);
    try {
        const results = await Promise.all(
            agents.map(({ agentId, runtime }) => runtime.run({ kind: 'barrier', commandId: `${agentId}-armed`, barrierId: BARRIER_ID, timeoutMs: 5_000 }))
        );

        expect(results.map((result) => [result.ok, result.value])).toEqual([
            [true, { barrierId: BARRIER_ID, outcome: 'released', arrivedAgentIds: ['agent-1', 'agent-2'] }],
            [true, { barrierId: BARRIER_ID, outcome: 'released', arrivedAgentIds: ['agent-1', 'agent-2'] }]
        ]);
    }
    finally {
        stop();
    }
});
