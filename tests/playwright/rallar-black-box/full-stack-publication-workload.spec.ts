import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
    readFullStackApiBaseUrl,
    readFullStackSpaBaseUrl
} from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { readFullStackControlBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-control-server.ts';
import { readPublicationWorkloadEvidence } from '../../../apps/rallar-black-box/scripts/publication-workload-verdict/read-publication-workload-evidence.ts';
import {
    createPublicationWorkloadManifestEntry,
    type PublicationWorkloadPoint
} from '../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { computePublicationWorkloadMinimumCount } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-plan.ts';
import {
    createPublicationWorkloadRecipes,
    type PublicationWorkloadRecipes
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadFigures } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/to-publication-workload-figures.ts';
import { computePublicationWorkloadVerdict } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import {
    decodePublicationWorkloadAgentRuns,
    resolvePublicationWorkloadResultValue,
    type PublicationWorkloadAgentRun,
    type PublicationWorkloadEvidence
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import { PUBLICATION_WORKLOAD_STATS_COMMAND_IDS } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-run.ts';
import {
    decodeDistributedRunManifest,
    toDistributedRunManifestValidationText
} from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import {
    resolveHetznerRunManifestPrincipals,
    toHetznerRunManifestPrincipalAgentIds
} from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { readAgentPrincipal } from '../../../scripts/hosted-rallar/actions/write-hetzner-run-manifest-principals.ts';

import { computeAllLocalAlmObservationDeadlines } from './compute-all-local-alm-observation-deadlines.ts';
import { uniqueSuffix } from './full-stack-helpers.ts';
import {
    createOwnedHeadlessWorkerCredentials,
    startOwnedHeadlessWorker,
    stopOwnedHeadlessWorker,
    waitForOwnedWorkerAgents,
    type OwnedHeadlessWorkerCleanup,
    type OwnedHeadlessWorkerCredential,
    type OwnedHeadlessWorkerLaunch
} from './owned-headless-worker.ts';
import { PUBLICATION_WORKLOAD_LOCAL_POINTS } from './publication-workload-local-points.ts';
import { runOwnedWorkerManifest } from './run-owned-worker-manifest.ts';

test('is asked for a point it holds', () => {
    test.skip(!isHeadlessFullStackOptedIn(), 'Opt-in standalone headless full-stack observation required');
    expect(
        PUBLICATION_WORKLOAD_LOCAL_POINTS.map(({ name }) => name),
        'RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT names a point of this proof'
    ).toContain(process.env.RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT);
});

// One point a Playwright run: every launch gives the same users, `controller-01` onward, a new password, so the API
// must be new to the point. The terminal wait is the manifest's own terminal timeout, and the harness abort, the owned
// worker's idle exit and the test's limit are derived from it.
for (const point of PUBLICATION_WORKLOAD_LOCAL_POINTS) {
    test(`runs the publication workload ${point.name} point and records its figures`, async ({}, testInfo) => {
        test.skip(!isHeadlessFullStackOptedIn(), 'Opt-in standalone headless full-stack observation required');
        test.skip(
            process.env.RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT !== point.name,
            'RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT names another point'
        );
        expect(
            process.env.RALLAR_BLACK_BOX_STORAGE_DIR,
            'The control server keeps whole results only in recorder storage, selected before it starts'
        ).toBeTruthy();
        const recipes = createPublicationWorkloadRecipes(point.parameters).fold((issues) => {
            throw new Error(`The ${point.name} point is no point of the family: ${JSON.stringify(issues)}`);
        }, (valid) => valid);
        const credentials = createOwnedHeadlessWorkerCredentials(computeAgentCount(recipes));
        const artifactDir = testInfo.outputPath('observation');
        const manifestPath = path.join(artifactDir, 'source-manifest.json');
        const manifest = await resolveLocalPointPrincipals(
            createLocalPointManifest(point, recipes, manifestPath),
            credentials
        );
        const deadlines = computeAllLocalAlmObservationDeadlines(manifest);
        test.setTimeout(deadlines.testTimeoutMs);
        const controlBaseUrl = readFullStackControlBaseUrl();
        const launch: OwnedHeadlessWorkerLaunch = {
            services: { apiBaseUrl: readFullStackApiBaseUrl(), spaBaseUrl: readFullStackSpaBaseUrl(), controlBaseUrl },
            manifest,
            credentials,
            idleExitMs: deadlines.harnessTimeoutMs
        };
        const harnessAbort = new AbortController();
        const harnessTimer = setTimeout(() => harnessAbort.abort(), deadlines.harnessTimeoutMs);
        const worker = startOwnedHeadlessWorker(launch);
        worker.on('error', () => harnessAbort.abort());
        let cleanup: OwnedHeadlessWorkerCleanup | undefined;

        try {
            await waitForOwnedWorkerAgents(worker, launch, harnessAbort.signal);
            const operation = await runOwnedWorkerManifest({
                controlBaseUrl,
                manifestPath,
                manifestText: `${JSON.stringify(manifest, null, 2)}\n`,
                artifactDir,
                rtcCaptureMode: undefined,
                terminalTimeoutMs: deadlines.terminalTimeoutMs,
                signal: harnessAbort.signal,
                prepareEvidenceExport: async () => {
                    cleanup = await stopOwnedHeadlessWorker(worker);
                    expect(cleanup, 'The worker ends before its evidence is read').toBe('reaped');
                }
            });
            expect(operation.left, 'The distributed run passes and exports its evidence').toBeUndefined();
            const evidence = (await readPublicationWorkloadEvidence(artifactDir)).fold(({ issues }) => {
                throw new Error(`The run's evidence cannot be read: ${issues.join('; ')}`);
            }, (read) => read);
            const verdict = computePublicationWorkloadVerdict({
                parameters: point.parameters,
                rooms: recipes.rooms,
                evidence
            });
            const figures = verdict.outcome === 'unusable' || verdict.evidence === 'incomplete'
                ? undefined
                : verdict.figures;
            const figuresPath = testInfo.outputPath('publication-workload-figures.json');
            await writeFile(figuresPath, `${JSON.stringify(figures ?? verdict, null, 2)}\n`);
            await testInfo.attach('publication-workload-figures.json', {
                path: figuresPath,
                contentType: 'application/json'
            });

            expect(
                verdict.outcome === 'unusable' ? verdict.issues : verdict.failures,
                'No stable subscriber lost a frame it was owed or logged one twice'
            ).toEqual([]);
            expectPointFigures(figures!);
            expectChurnFigures(figures!);
            expectExclusionFigures(figures!);
            expectLatenessFigures(figures!);
            expectAgentPages(recipes, evidence);
        }
        finally {
            clearTimeout(harnessTimer);
            harnessAbort.abort();
            // A worker already reaped is not stopped again: the stop signals its process group, and that id may by now
            // name another group.
            if (cleanup !== 'reaped') {
                cleanup = await stopOwnedHeadlessWorker(worker);
            }
            // Soft: a throw from here would replace the failure the test ended on.
            expect.soft(cleanup, 'The test leaves no worker running').not.toBe('unreaped');
        }
    });
}

/** Only a caller that sets both opt-ins asks for this proof; `npm run test:rallar` loads the file and sets neither. */
function isHeadlessFullStackOptedIn(): boolean {
    return process.env.RALLAR_BLACK_BOX_FULL_STACK === '1' && process.env.RALLAR_BLACK_BOX_FULL_STACK_HEADLESS === '1';
}

/**
 * Every room holds the figures of each of its agents; every publisher's stage handed enough frames to a carrier; every
 * message a subscriber received gave an age; and each delivered figure covers exactly its subscribers. What arrived is
 * the family verdict's to judge. No latency level, no percentile and no rate is asserted.
 */
function expectPointFigures(figures: PublicationWorkloadFigures): void {
    const { configured: { parameters, plan }, measured } = figures;
    for (const [index, room] of measured.rooms.entries()) {
        const roomName = `room ${index + 1}`;
        expect(room.publishers, `Every publisher of ${roomName} has figures`).toHaveLength(parameters.publisherCount);
        expect(room.subscribers, `Every stable subscriber of ${roomName} has figures`)
            .toHaveLength(plan.stableSubscriberCount);
        expect(room.churners, `Every churning subscriber of ${roomName} has figures`)
            .toHaveLength(plan.churningSubscriberCount);
        for (const { agentId, publicationStage } of room.publishers) {
            expect(publicationStage.counters.admitted, `The stage of ${agentId} handed enough frames to a carrier`)
                .toBeGreaterThanOrEqual(plan.minAcceptedSends);
        }
        for (const { agentId, unrecordedSamples, sampleAgeMs } of room.subscribers) {
            expect(unrecordedSamples, `Every message ${agentId} received gave an age`).toBe(0);
            // A stamp that is no send time reads as an age far above any window.
            expect(
                sampleAgeMs.kind === 'recorded' && sampleAgeMs.max < parameters.windowMs,
                `The oldest sample of ${agentId} is younger than the window: ${JSON.stringify(sampleAgeMs)}`
            ).toBe(true);
        }
        expect(room.delivered.sampleAgeMs.kind, `${roomName} states one delivered sample age`).toBe('recorded');
        expect(room.delivered.observed, `The delivered figure of ${roomName} counts every subscriber's messages`)
            .toBe(computeSum(room.subscribers.map((subscriber) => subscriber.observed)));
    }
    expect(
        measured.delivered.sampleAgeMs.kind === 'recorded' && measured.delivered.sampleAgeMs.count,
        'The delivered sample age of the point holds every age of every room'
    ).toBe(
        computeSum(
            measured.rooms.map(({ delivered: { sampleAgeMs } }) =>
                sampleAgeMs.kind === 'recorded' ? sampleAgeMs.count : 0
            )
        )
    );
}

/**
 * Every churner's page logged each frame once, and a churner got enough of the frames it was owed: those
 * sent before its first leave and after each ready point. Every cycle was owed a frame after its ready point, so no
 * cycle passes having measured nothing after its rejoin. A subscription churner over `rtc` logged no copy between an
 * unsubscribe's return and the next subscribe's start: its page delivers a granted copy only under an active election.
 * Over `ws` that count is reported, not asserted: the server may still send the one copy it had in flight when the
 * election ended. What a membership churner got while away, and how long each rejoin took, is reported, not asserted.
 */
function expectChurnFigures(figures: PublicationWorkloadFigures): void {
    const { configured: { parameters }, measured } = figures;
    const gatesAway = parameters.churn.kind === 'cycles' && parameters.churn.of === 'subscription' &&
        parameters.carrier === 'rtc';
    for (const room of measured.rooms) {
        for (const { agentId, duplicateArrivals } of room.churners) {
            expect(duplicateArrivals, `The page of ${agentId} logged no frame twice`).toBe(0);
        }
        for (const { agentId, churn } of gatesAway ? room.churners : []) {
            expect(churn.copiesWhileAway, `The page of ${agentId} logged no copy while it held no election`).toBe(0);
        }
        for (const { agentId, churn } of room.churners) {
            expect(churn.owedDelivered, `${agentId} received enough of the ${churn.owedFrames} frames it was owed`)
                .toBeGreaterThanOrEqual(
                    computePublicationWorkloadMinimumCount(churn.owedFrames, parameters.minReceiveRatio)
                );
            for (const [index, { owedAfterReady }] of churn.cycles.entries()) {
                expect(owedAfterReady, `${agentId} was owed a frame after the ready point of cycle ${index + 1}`)
                    .toBeGreaterThanOrEqual(1);
            }
        }
    }
}

/**
 * On a granted topic, no page of an excluded member logged a frame copy or took a frame's dispatch toward its
 * application: the recipe's own gates, read again from the record. What it admitted and did not deliver is reported,
 * not asserted. A point on the room topic excludes no one.
 */
function expectExclusionFigures(figures: PublicationWorkloadFigures): void {
    const { configured: { plan }, measured } = figures;
    for (const room of measured.rooms) {
        expect(room.excluded, 'Every excluded member has figures')
            .toHaveLength(plan.unsubscribedHolderCount + plan.nonHolderCount);
        for (const { agentId, role, recordedCopies, deliveredFrames } of room.excluded) {
            expect(recordedCopies, `The page of ${agentId}, a ${role}, logged no frame copy`).toBe(0);
            expect(deliveredFrames, `The page of ${agentId}, a ${role}, dispatched no frame to its application`).toBe(
                0
            );
        }
    }
}

/**
 * A point that measures its lateness has each publisher's boundaries: its page logged an opportunity for every frame its
 * stage admitted, and no opportunity ran less than one cadence after the one before. At or above the cadence the stage
 * staged enough of its frames and settled every one it staged. No lateness, no opportunity count against the grid, no
 * percentile and no rate is asserted.
 */
function expectLatenessFigures(figures: PublicationWorkloadFigures): void {
    const { configured: { parameters, plan }, measured } = figures;
    if (parameters.lateness.kind !== 'measured') {
        return;
    }
    for (const room of measured.rooms) {
        for (const { agentId, boundaries, publicationStage: { counters } } of room.publishers) {
            expect(boundaries, `The record reads the boundaries of ${agentId}`).not.toBeNull();
            expect(boundaries?.selectedFrames, `The page of ${agentId} logged an opportunity for every admitted frame`)
                .toBe(counters.admitted);
            expect(boundaries?.shortIntervals, `No opportunity of ${agentId} ran under one cadence after the last`)
                .toBe(0);
            if (plan.offer === 'at-or-above-cadence') {
                expect(counters.staged, `The stage of ${agentId} staged enough of its frames`)
                    .toBeGreaterThanOrEqual(plan.minStagedSends);
                expect(
                    counters.staged,
                    `The stage of ${agentId} settled every value it staged: admitted, superseded, expired or cancelled`
                ).toBe(counters.admitted + counters.superseded + counters.expired + counters.cancelled);
            }
        }
    }
}

/**
 * A granted point's manifest names each agent its owner grants as `{principal:<agentId>}`, and a principal exists only
 * once the agent's user does. So each such user is registered here, under the password its agent then signs in with,
 * and the manifest is resolved as a hosted run's materializer resolves it; the agent's own registration finds the user
 * and signs in as it. A manifest that names no principal comes back as it is.
 */
async function resolveLocalPointPrincipals(
    manifest: RallarBlackBoxDistributedRunManifest,
    credentials: readonly OwnedHeadlessWorkerCredential[]
): Promise<RallarBlackBoxDistributedRunManifest> {
    const agentIds = toHetznerRunManifestPrincipalAgentIds(manifest);
    const principalIdsByAgentId: Record<string, string> = {};
    for (const credential of credentials.filter(({ username }) => agentIds.includes(username))) {
        principalIdsByAgentId[credential.username] = (await readAgentPrincipal(readFullStackApiBaseUrl(), credential))
            .fold((failure) => {
                throw new Error(`${credential.username}: ${failure}`);
            }, (principalId) => principalId);
    }
    const resolved = resolveHetznerRunManifestPrincipals(manifest, principalIdsByAgentId).fold((failure) => {
        throw new Error(`The point's manifest names principals no registered user gives: ${JSON.stringify(failure)}`);
    }, (value) => value);
    return decodeDistributedRunManifest(resolved).fold((issues) => {
        throw new Error(toDistributedRunManifestValidationText(issues));
    }, (decoded) => decoded);
}

/** A page the product held over its volatile budget would have refused frames the verdict then blames on delivery. */
function expectAgentPages(recipes: PublicationWorkloadRecipes, evidence: PublicationWorkloadEvidence): void {
    const roles = recipes.rooms.flatMap((room) => room.roles);
    const agentRuns = decodePublicationWorkloadAgentRuns(evidence)
        .fold<readonly PublicationWorkloadAgentRun[]>(() => [], (runs) => runs);
    expect(agentRuns, 'Every agent of the point left its results').toHaveLength(computeAgentCount(recipes));
    for (const run of agentRuns) {
        const role = roles.find(({ recipe }) => recipe.recipeId === run.recipeId);
        expect(
            resolvePublicationWorkloadResultValue(run, PUBLICATION_WORKLOAD_STATS_COMMAND_IDS[role!.kind]),
            `The page of ${run.agentId} was never overloaded`
        ).toMatchObject({ rallar: { alm: { overloaded: false } } });
    }
}

/**
 * The point's role-map manifest as the hosted catalogue builds it. A control run holds a barrier id once, so each run of
 * the test is a control run of its own.
 */
function createLocalPointManifest(
    point: PublicationWorkloadPoint,
    recipes: PublicationWorkloadRecipes,
    filePath: string
): RallarBlackBoxDistributedRunManifest {
    const runId = `publication-workload-${uniqueSuffix()}`;
    const entry = createPublicationWorkloadManifestEntry({
        filePath,
        title: `Publication workload ${point.name} local point`,
        distributedRunId: `${runId}-${point.name}`,
        point,
        apiReplicaFault: null,
        recipes
    });
    return { ...entry.manifest, controlRunId: runId };
}

/** The agents of every room together, each running one recipe. */
function computeAgentCount(recipes: PublicationWorkloadRecipes): number {
    return computeSum(recipes.rooms.flatMap((room) => room.roles.map((role) => role.agentCount)));
}

function computeSum(counts: readonly number[]): number {
    return counts.reduce((sum, count) => sum + count, 0);
}
