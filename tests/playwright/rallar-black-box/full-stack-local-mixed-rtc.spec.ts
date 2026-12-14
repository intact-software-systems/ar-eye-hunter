import { expect, test } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';

import type { JsonValue } from '@shared-test/json-compare/compare-json-values.ts';
import {
    decodeBarrierResolution,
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

const fleets = [{ github: '2', cloudflare: '1' }];
if (process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_SCALE === '1') {
    test.describe.configure({ mode: 'serial', retries: 0 });
    fleets.push(
        { github: '5', cloudflare: '5' },
        { github: '15', cloudflare: '15' }
    );
}

for (const { github, cloudflare } of fleets) {
    const title = `local mixed RTC fleet ${github}+${cloudflare} delivers reciprocal controls` +
        ' and keeps missing starts diagnostic only';
    test(title, async ({ browser, request }) => {
        const fleet = computeMixedFleet(github, cloudflare);
        if (!fleet) {
            throw new Error(`Expected a supported ${github}+${cloudflare} fleet`);
        }
        const { roster } = fleet;
        const { runId, rows, events, samples } = await runLocalMixedRtc({ browser, request }, roster);
        expectLayoutRelease(runId, roster, events);
        const ice = computeFleetIceReport(
            runId,
            roster,
            samples.flatMap((sample) => decodeObservation(runId, sample, roster))
        );
        const evidence = { runId, roster, rows, events };
        const report = computeFleetReceipts(evidence);
        const { ready, delivery, passed, diagnosis } = report;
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
                planned,
                sampled,
                measured,
                routes: ice.routes
            })
        );
        expect(measured, 'Each observer needs a selected direct or TURN route with an RTT').toBe(fleet.total);
        expect(passed, 'Connected reciprocal fleet delivery').toBe(true);
        expect(ready).toBe(fleet.total);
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

function expectLayoutRelease(runId: string, roster: MixedRoster, events: readonly JsonValue[]): void {
    const agents = [...roster.github, ...roster.cloudflare].sort();
    const rounds = new Set<string>();
    for (const agentId of agents) {
        const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
        const releases = [];
        const sends = [];
        for (const row of events) {
            if (!isJsonObject(row) || row.agentId !== agentId || !isJsonObject(row.value)) {
                continue;
            }
            const event = row.value;
            const { topic, payload } = event;
            if (topic === REALTIME_SEND_STARTED) {
                sends.push(decodeFleetCommandRuntime(event, undefined, scope));
            }
            if (topic !== RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC || !isJsonObject(payload)) {
                continue;
            }
            const resolution = decodeBarrierResolution(payload.resolution).right;
            if (resolution?.outcome === 'released' && resolution.layoutStatus === 'ready') {
                expect(resolution.arrivedAgentIds.toSorted()).toEqual(agents);
                if (typeof payload.barrierId !== 'string' || !payload.barrierId.startsWith('mixed-layout-')) {
                    throw new Error('Unexpected layout release for ' + agentId);
                }
                rounds.add(payload.barrierId);
                releases.push(decodeFleetCommandRuntime(event, undefined, scope));
            }
        }
        const [release] = releases;
        const [send] = sends;
        if (!release || !send || releases.length !== 1 || sends.length !== 1) {
            throw new Error('Expected one ready release and one send for ' + agentId);
        }
        expect(matchesFleetCommandRuntime(release, send), agentId).toBe(true);
        expect(release.eventOrdinal, agentId).toBeLessThan(send.eventOrdinal);
    }
    expect(rounds.size, 'Every agent starts sending from the same ready round').toBe(1);
}
