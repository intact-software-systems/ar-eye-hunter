import { expect, test } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';

import type { JsonComparisonObject, JsonValue } from '@shared-test/json-compare/compare-json-values.ts';
import {
    decodeBarrierArrival,
    decodeBarrierResolution,
    RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC,
    RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeFleetReplay } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-replay.ts';
import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import {
    computeMixedFleet,
    type MixedRoster
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeMixedRtcReceipts,
    decodeObservation
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { computeParticipants } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-participants.ts';
import {
    decodeFleetCommandRuntime,
    matchesFleetCommandRuntime
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-command-runtime.ts';
import { REALTIME_SEND_STARTED } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-formation-diagnostic.ts';
import {
    isJsonObject,
    toMixedStartCommandId
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import {
    expectMembershipSchedule,
    type LocalMembershipSchedule
} from './distributed-recipes/local-membership-schedule.ts';
import { runLocalMixedRtc } from './distributed-recipes/run-local-mixed-rtc.ts';

test.skip(() => test.info().project.metadata.localMixedRtc !== true, 'Requires the validated local mixed RTC stack.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('local mixed RTC pair delivers both controls and measures a selected ICE route', async ({ browser, request }) => {
    const { runId, rows, events, samples } = await runLocalMixedRtc({ browser, request }, mixedRtcRoster);
    expectLayoutRelease(runId, mixedRtcRoster, events);
    const { githubToCloudflare, cloudflareToGithub, passed, observations } = computeMixedRtcReceipts(
        runId,
        rows,
        samples
    );
    const routes = computeIceSummary(observations);
    console.log(JSON.stringify({ githubToCloudflare, cloudflareToGithub, passed, routes }));

    expect(passed, 'Both correlated receipts and both successful recipes are required').toBe(true);
    expect(routes.some((route) => route.route !== 'unknown' && route.measured > 0), 'Measured ICE path').toBe(true);
});

if (process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_STAGGER === '1') {
    test('local mixed RTC preserves convergence after a 14s stagger', async ({ browser, request }) => {
        const fleet = computeMixedFleet('2', '1');
        if (!fleet) {
            throw new Error('Expected a supported 2+1 fleet');
        }
        const { roster } = fleet;
        const { runId, rows, events, timing } = await runLocalMixedRtc({ browser, request, stagger: true }, roster);
        expect(timing.arrivalMs).toHaveLength(1);
        expect(timing.verdictMs).toHaveLength(fleet.total);
        // Allow for sub-millisecond timer rounding on the host.
        expect(timing.arrivalMs[0]).toBeGreaterThanOrEqual(13_999);
        expect(Math.min(...timing.verdictMs)).toBeGreaterThanOrEqual(1_999);
        const elapsed = expectLayoutRelease(runId, roster, events);
        expect(elapsed).toBeGreaterThan(15_000);
        const report = computeFleetReceipts({ runId, roster, rows, events });
        expect(report.passed).toBe(true);
        console.log(JSON.stringify({ timing, elapsed, delivery: report.delivery }));
    });
}

interface LocalFleet {
    readonly github: string;
    readonly cloudflare: string;
    readonly schedule?: LocalMembershipSchedule.Mode;
}

const scale = process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_SCALE === '1';
const negotiation = process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_NEGOTIATION === '1';
if (scale || negotiation) {
    // A failed control must not skip the remaining negotiation experiments.
    test.describe.configure({ mode: negotiation ? 'default' : 'serial', retries: 0 });
}

const fleets: LocalFleet[] = [{ github: '2', cloudflare: '1' }];
if (scale) {
    fleets.push(
        { github: '5', cloudflare: '5' },
        { github: '15', cloudflare: '15' }
    );
}

if (negotiation) {
    fleets.push(
        { github: '15', cloudflare: '15', schedule: 'synchronized' },
        { github: '25', cloudflare: '25', schedule: 'synchronized' },
        { github: '25', cloudflare: '25', schedule: 'staggered' },
        { github: '25', cloudflare: '25', schedule: 'two waves' }
    );
}

for (const { github, cloudflare, schedule } of fleets) {
    const prefix = schedule ? `negotiation ${schedule} ` : '';
    const title = `${prefix}local mixed RTC fleet ${github}+${cloudflare} delivers reciprocal controls` +
        ' and keeps missing starts diagnostic only';
    test(title, async ({ browser, request }) => {
        const fleet = computeMixedFleet(github, cloudflare);
        if (!fleet) {
            throw new Error(`Expected a supported ${github}+${cloudflare} fleet`);
        }
        const { roster } = fleet;
        const { runId, rows, events, samples, joins } = await runLocalMixedRtc({ browser, request, schedule }, roster);
        if (schedule) {
            expectMembershipSchedule(schedule, fleet.total, joins);
        }
        expectLayoutRelease(runId, roster, events);
        const ice = computeFleetIceReport(
            runId,
            roster,
            samples.flatMap((sample) => decodeObservation(runId, sample, roster))
        );
        const evidence = { runId, roster, rows, events };
        const report = computeFleetReceipts(evidence);
        const { ready, delivery, passed, diagnosis, roomEntries } = report;
        const readiness = { observed: 0, targets: 0, readyPeers: 0, readyNotDeclared: 0, declaredNotReady: 0 };
        for (const { targets, formation } of report.agents) {
            if (formation.status === 'observed') {
                readiness.observed++;
                readiness.targets += targets;
                readiness.readyPeers += formation.readyPeers;
                readiness.readyNotDeclared += formation.readyNotDeclared;
                readiness.declaredNotReady += formation.declaredNotReady;
                // An asynchronous snapshot can differ from the send. Both sides must still agree on the overlap.
                expect(targets - formation.declaredNotReady).toBe(formation.readyPeers - formation.readyNotDeclared);
            }
        }
        const { planned, sampled, measured } = ice.coverage;
        console.log(
            JSON.stringify({
                ready,
                delivery,
                passed,
                readiness,
                diagnosis,
                roomEntries,
                planned,
                sampled,
                measured,
                routes: ice.routes
            })
        );
        expect(measured, 'Each observer needs a selected direct or TURN route with an RTT').toBe(fleet.total);
        expect(passed, 'Connected reciprocal fleet delivery').toBe(true);
        expect(ready).toBe(fleet.total);
        expect(roomEntries, 'Every page states its room join').toMatchObject({ joins: fleet.total, returns: 0 });
        expect(readiness.observed).toBe(fleet.total);
        expect(diagnosis.sendLayouts.status, 'All sends must observe the same active layout').toBe('agreed');
        expect(diagnosis.selectionAgents).toEqual({ observed: fleet.total, missing: 0, invalid: 0 });
        expect(diagnosis.sendReadiness['fully-ready'], 'Every fleet sender waited for its current neighbors').toBe(
            fleet.total
        );
        expect(diagnosis.selectedResults).toBe(Object.values(delivery).reduce((total, row) => total + row.planned, 0));
        expect(diagnosis.omissions).toEqual({ ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 });

        const offline = computeFleetReplay(evidence, JSON.parse(JSON.stringify(ice)));
        expect(isDeepStrictEqual(offline, { ...report, ...ice }), 'Replay preserves receipts and ICE coverage').toBe(
            true
        );

        const { connections } = computeParticipants(evidence);
        const retained = fleet.total === 3 ? roster.github : [roster.github[0], roster.cloudflare[0]];
        const withheld = connections.filter((agent) => !retained.includes(agent.id));
        const starts = new Set(withheld.map((agent) => toMixedStartCommandId(runId, agent.id)));
        const remaining = rows.filter((row) => typeof row.commandId !== 'string' || !starts.has(row.commandId));
        expect(remaining.length).toBe(rows.length - (fleet.total - 2));
        const replay = computeFleetReceipts({ ...evidence, rows: remaining });
        expect(replay.passed).toBe(false);
        expect(replay.ready).toBe(2);
        expect(replay.diagnosis.sendLayouts).toMatchObject({ status: 'incomplete', missing: fleet.total - 2 });
        expect(replay.commandOnly.length).toBe(fleet.total - 2);

        // The two retained agents may have no direct edge in the complete reciprocal graph.
        const [first, second] = connections.filter((agent) => retained.includes(agent.id));
        const sameProvider = first.github === second.github;
        const cross = Number(!sameProvider && first.targets.includes(second.session));
        const empty = { planned: 0, sent: 0, received: 0, missing: 0, duplicates: 0 };
        const across = { ...empty, planned: cross, sent: cross, received: cross };
        expect(replay.delivery).toEqual({
            githubToGithub: sameProvider ? delivery.githubToGithub : empty,
            githubToCloudflare: across,
            cloudflareToGithub: across,
            cloudflareToCloudflare: empty
        });

        const withheldSessions = new Set(withheld.map((agent) => agent.session));
        for (const { id, targets } of withheld) {
            const diagnostic = replay.commandOnly.find((agent) => agent.agentId === id);
            const final = report.agents.find((agent) => agent.agentId === id);
            if (!diagnostic || !final) {
                throw new Error('A withheld agent needs both final and command-only evidence');
            }
            expect(diagnostic.recipe).toEqual({ status: 'success', childResultCount: 8, passed: 8, failed: 0 });
            expect(diagnostic.steps).toEqual([
                { commandId: 'rtc-absence-connect', status: 'success' },
                { commandId: 'mixed-connected', status: 'success' },
                { commandId: 'rtc-absence-send-control', status: 'success' },
                { commandId: 'rtc-absence-positive-control', status: 'success' },
                { commandId: 'rtc-absence-no-leak-probe', status: 'success' },
                { commandId: 'rtc-absence-no-send-failures', status: 'success' },
                { commandId: 'rtc-absence-stats', status: 'success' }
            ]);
            expect(diagnostic.send?.selection).toEqual(final.selection);
            expect(diagnostic.send?.selectedResults).toBe(targets.length);
            expect(diagnostic.sent).toBe(targets.length);
            expect(diagnostic.outboundReceipts).toBe(targets.length);
            expect(diagnostic.inboundReceipts).toBe(targets.length);
            const partialPeers = targets.filter((peer) => withheldSessions.has(peer)).length;
            expect(diagnostic.commandPeerReceipts).toEqual({ outbound: partialPeers, inbound: partialPeers });
        }
    });
}

function expectLayoutRelease(runId: string, roster: MixedRoster, events: readonly JsonValue[]): number {
    const agents = [...roster.github, ...roster.cloudflare].sort();
    const rounds = new Set<string>();
    const elapsed = [];
    for (const agentId of agents) {
        const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
        const phases = [];
        for (const row of events) {
            if (!isJsonObject(row) || row.agentId !== agentId || !isJsonObject(row.value)) {
                continue;
            }
            const event = row.value;
            const name = checkPhase(event, agents, rounds);
            if (!name) {
                continue;
            }
            const runtime = decodeFleetCommandRuntime(event, undefined, scope);
            if (!runtime || typeof event.atEpochMs !== 'number') {
                throw new Error('Missing phase history for ' + agentId);
            }
            expect(matchesFleetCommandRuntime(runtime, phases[0]?.runtime), agentId).toBe(true);
            phases.push({ name, runtime, atEpochMs: event.atEpochMs });
        }
        phases.sort((a, b) => a.runtime.eventOrdinal - b.runtime.eventOrdinal);
        for (let i = 1; i < phases.length; i++) {
            expect(phases[i].runtime.eventOrdinal).toBeGreaterThan(phases[i - 1].runtime.eventOrdinal);
        }
        expect(phases.map((phase) => phase.name), agentId).toEqual([
            'mixed-connected',
            'connected',
            'mixed-layout-1',
            'ready',
            'send'
        ]);
        elapsed.push(phases[4].atEpochMs - phases[0].atEpochMs);
    }
    expect(rounds.size, 'Every agent starts sending from the same ready round').toBe(1);
    return Math.max(...elapsed);
}

function checkPhase(event: JsonComparisonObject, agents: readonly string[], rounds: Set<string>): string | undefined {
    const { topic, payload } = event;
    if (topic === REALTIME_SEND_STARTED) {
        return 'send';
    }
    if (topic === RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC) {
        const arrival = decodeBarrierArrival(event).right;
        if (arrival?.barrierId === 'mixed-connected' || arrival?.barrierId === 'mixed-layout-1') {
            expect(Boolean(arrival.layout)).toBe(arrival.barrierId === 'mixed-layout-1');
            return arrival.barrierId;
        }
        return undefined;
    }
    if (topic !== RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC || !isJsonObject(payload)) {
        return undefined;
    }
    const resolution = decodeBarrierResolution(payload.resolution).right;
    if (resolution?.outcome !== 'released') {
        throw new Error('Missing barrier release');
    }
    expect(resolution.arrivedAgentIds.toSorted()).toEqual(agents);
    if (payload.barrierId === 'mixed-connected') {
        expect(resolution.layoutStatus).toBeUndefined();
        return 'connected';
    }
    if (resolution.layoutStatus !== 'ready') {
        return undefined;
    }
    if (typeof payload.barrierId !== 'string' || !payload.barrierId.startsWith('mixed-layout-')) {
        throw new Error('Unexpected layout release');
    }
    rounds.add(payload.barrierId);
    return 'ready';
}
