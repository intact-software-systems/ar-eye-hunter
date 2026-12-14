import { expect, test } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeFleetReplay } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-replay.ts';
import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeMixedRtcReceipts,
    decodeObservation
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { toMixedStartCommandId } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { runLocalMixedRtc } from './distributed-recipes/run-local-mixed-rtc.ts';

test.skip(() => test.info().project.metadata.localMixedRtc !== true, 'Requires the validated local mixed RTC stack.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('local mixed RTC pair delivers both controls and measures a selected ICE route', async ({ browser, request }) => {
    const { runId, rows, samples } = await runLocalMixedRtc({ browser, request }, mixedRtcRoster);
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

const fleets = [{ github: '2', cloudflare: '1', checkMissingStart: true }];
if (process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_SCALE === '1') {
    test.describe.configure({ mode: 'serial', retries: 0 });
    fleets.push(
        { github: '5', cloudflare: '5', checkMissingStart: false },
        { github: '15', cloudflare: '15', checkMissingStart: false }
    );
}

for (const { github, cloudflare, checkMissingStart } of fleets) {
    const title = `local mixed RTC fleet ${github}+${cloudflare} delivers reciprocal controls` +
        (checkMissingStart ? ' and keeps a missing start diagnostic only' : '');
    test(title, async ({ browser, request }) => {
        const fleet = computeMixedFleet(github, cloudflare);
        if (!fleet) {
            throw new Error(`Expected a supported ${github}+${cloudflare} fleet`);
        }
        const { roster } = fleet;
        const { runId, rows, events, samples } = await runLocalMixedRtc({ browser, request }, roster);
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
        expect(diagnosis.selectionAgents).toEqual({ observed: fleet.total, missing: 0, invalid: 0 });
        expect(diagnosis.selectedResults).toBe(Object.values(delivery).reduce((total, row) => total + row.planned, 0));
        expect(diagnosis.omissions).toEqual({ ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 });

        const offline = computeFleetReplay(evidence, JSON.parse(JSON.stringify(ice)));
        expect(isDeepStrictEqual(offline, { ...report, ...ice }), 'Replay preserves receipts and ICE coverage').toBe(
            true
        );

        if (!checkMissingStart) {
            return;
        }

        const agentId = roster.cloudflare[0];
        const commandId = toMixedStartCommandId(runId, agentId);
        const remaining = rows.filter((row) => row.commandId !== commandId);
        expect(remaining.length).toBe(rows.length - 1);
        const replay = computeFleetReceipts({ runId, roster, rows: remaining, events });
        expect(replay.passed).toBe(false);
        expect(replay.ready).toBe(2);
        expect(replay.delivery.githubToCloudflare.received).toBe(0);
        expect(replay.delivery.cloudflareToGithub.received).toBe(0);
        expect(replay.delivery.githubToGithub).toEqual(delivery.githubToGithub);
        expect(replay.commandOnly.length).toBe(1);
        const [diagnostic] = replay.commandOnly;
        expect(diagnostic.agentId === agentId).toBe(true);
        expect(diagnostic.recipe).toEqual({ status: 'success', childResultCount: 9, passed: 9, failed: 0 });
        expect(diagnostic.steps).toEqual([
            { commandId: 'rtc-absence-connect', status: 'success' },
            { commandId: 'mixed-settle', status: 'success' },
            { commandId: 'rtc-absence-send-control', status: 'success' },
            { commandId: 'rtc-absence-positive-control', status: 'success' },
            { commandId: 'rtc-absence-no-leak-probe', status: 'success' },
            { commandId: 'rtc-absence-no-send-failures', status: 'success' },
            { commandId: 'rtc-absence-stats', status: 'success' }
        ]);
        expect(diagnostic.sent).toBe(delivery.cloudflareToGithub.sent);
        expect(diagnostic.outboundReceipts).toBe(delivery.cloudflareToGithub.received);
        expect(diagnostic.inboundReceipts).toBe(delivery.githubToCloudflare.received);
    });
}
