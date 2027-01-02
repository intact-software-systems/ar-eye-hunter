import { spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import type { JsonComparisonObject, JsonValue } from '@shared-test/json-compare/compare-json-values.ts';
import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedQualification } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import type { MixedRtcObservation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import {
    createTimedTrial,
    createTrial,
    type TimedTrial,
    type TrialStart
} from './create-trial.ts';

it('qualifies 9,900 recorded outcomes and still requires ICE from the hundredth observer', () => {
    const fleet = computeMixedFleet('50', '50');
    if (!fleet) {
        throw new Error('Expected a balanced 100-agent fleet');
    }
    const trial = createMeshTrial();
    const { runId, roster } = trial;
    const github = createObservations(roster.github, 'direct');
    const cloudflare = createObservations(roster.cloudflare, 'TURN');
    const ice = computeFleetIceReport(runId, roster, github);
    const directory = mkdtempSync(join(tmpdir(), 'mixed-capacity-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const results = join(directory, 'results.jsonl');
    const events = join(directory, 'events.jsonl');
    const artifact = join(directory, 'ice.json');
    writeFileSync(results, trial.rows.map((row) => JSON.stringify(toObservedStart(row))).join('\n'));
    const joins = [...roster.github, ...roster.cloudflare].map((agentId) => ({
        agentId,
        value: {
            topic: 'rallar.browser.connect.phase_completed',
            payload: { data: { phase: 'room-join', roomJoin: { answered503: 0, askedAgain: 0, durationMs: 900 } } }
        }
    }));
    writeFileSync(events, [...trial.events, ...joins].map((event) => JSON.stringify(event)).join('\n'));
    writeFileSync(artifact, JSON.stringify(ice));
    const replay = spawnSync(process.execPath, [
        'scripts/hosted-rallar/mixed-rtc/verify.ts',
        runId,
        '--fleet',
        '50',
        '50',
        results,
        events,
        artifact
    ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(replay.status, replay.stderr).toBe(0);
    const receipts: JsonValue = JSON.parse(replay.stdout);
    const githubPlacement = Array.from({ length: 5 }, (_, index) => ({
        shardIndex: index + 1,
        country: 'NO',
        edge: 'OSL',
        agentIds: roster.github.slice(index * 10, index * 10 + 10)
    }));
    const evidence = {
        runId,
        fleet,
        outcome: {
            runId,
            githubPlacement,
            failedShards: [],
            github: 50,
            cloudflare: 50,
            cloudflareOwner: 'cli',
            stage: 'complete',
            controllerSucceeded: true,
            cleanup: true,
            throttled: false
        },
        receipts,
        ice: decodeJsonValue(ice),
        cloudflare
    };
    const report = computeMixedQualification(evidence);
    expect(report.stopReason).toBeUndefined();
    expect(report.githubPlacement?.at(-1)).toEqual({ shardIndex: 5, count: 10, country: 'NO', edge: 'OSL' });
    expect(computeMixedQualification({ ...evidence, outcome: { ...evidence.outcome, githubPlacement: githubPlacement.slice(0, 4) } }).stopReason).toBe(
        'evidence'
    );
    expect(report).toMatchObject({
        measured: 100,
        timing: { connectionMs: { measured: 100 }, layoutMs: { measured: 100 }, deliveryMs: { measured: 100 } },
        delivery: { passed: true, sent: 9900, received: 9900, sendLayouts: { status: 'agreed', missing: 0 } },
        routes: [{ route: 'direct', measured: 125_000 }, { route: 'TURN', measured: 125_000 }]
    });
    expect(computeMixedQualification({ ...evidence, cloudflare: cloudflare.slice(0, -2500) })).toMatchObject({
        stopReason: 'ice',
        measured: 99,
        delivery: { passed: true, received: 9900 }
    });
});

function createMeshTrial(): TimedTrial {
    const everyone = Array.from({ length: 100 }, (_, index) => index);
    return createTimedTrial(createTrial(everyone.map((sender) => everyone.filter((peer) => peer !== sender)), 50));
}

function createObservations(agents: readonly string[], route: MixedRtcObservation['route']): MixedRtcObservation[] {
    return agents.flatMap((agentId) => Array.from({ length: 2500 }, () => ({ agentId, route, iceRttMs: 10 })));
}

function toObservedStart(row: TrialStart): JsonComparisonObject {
    const [connect, barrier, send] = row.fullResult.value.results;
    const { peerIds, results, roomId } = send.value;
    const observed = {
        ...send,
        kind: 'rtc.send',
        status: 'ok',
        value: {
            ...send.value,
            connection: 'absenceRtc',
            transport: 'realtime',
            laneId: 'realtime',
            roomRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: roomId },
            results: results.map((peer) => ({ ...peer, laneId: 'realtime' })),
            selection: {
                source: 'room-ready',
                room: {
                    state: 'open',
                    desiredPeerIds: peerIds,
                    readyPeerIds: peerIds,
                    acceptedLayoutIdentity: { groupRevision: 100, presenceRevision: 100, version: 1, state: 'active' }
                }
            }
        }
    };
    return { ...row, fullResult: { ...row.fullResult, value: { results: [connect, barrier, observed] } } };
}
