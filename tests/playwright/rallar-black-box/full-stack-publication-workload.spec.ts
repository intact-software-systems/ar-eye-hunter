import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
    readFullStackApiBaseUrl,
    readFullStackSpaBaseUrl
} from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { readFullStackControlBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-control-server.ts';
import {
    createBudgetedManifestEntry,
    HETZNER_DISTRIBUTED_MANIFEST_GROUP,
    toControllerAgentIds
} from '../../../apps/rallar-black-box/src/hetzner/hetzner-manifest-entry.ts';
import { decodeRallarBlackBoxTestResult } from '../../../packages/shared-test/rallar-bb-test/composite-results.ts';
import { PUBLICATION_WORKLOAD_EXCLUDED_ROLES } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-excluded-figures.ts';
import { computePublicationWorkloadMinimumCount } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-plan.ts';
import { toPublicationWorkloadChurnerCycleCommandIds } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-churner-commands.ts';
import {
    createPublicationWorkloadRecipes,
    resolvePublicationWorkloadPrincipals,
    toPublicationWorkloadCommandPrefix,
    type PublicationWorkloadRecipeRole,
    type PublicationWorkloadRecipes,
    type PublicationWorkloadRoleKind,
    type PublicationWorkloadRoleRecipe,
    type PublicationWorkloadRoomRecipes
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import { resolvePublicationWorkloadArrivalRows } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-arrivals.ts';
import { PUBLICATION_WORKLOAD_GAME_FRAME_BYTES } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/publication-workload-game-frame-bytes.ts';
import {
    toPublicationWorkloadFigures,
    type PublicationWorkloadFigures,
    type PublicationWorkloadRoomResults
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import type { ControlDistributedRunCommandLink } from '../../../packages/shared-test/rallar-bb-test/control-snapshots.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import type { RallarBlackBoxTestResult } from '../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import {
    decodeJsonValue,
    decodeNonBlankText,
    decodeRecord
} from '../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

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
import { readNativeDistributedRun, runOwnedWorkerManifest } from './run-owned-worker-manifest.ts';

/** One point this proof runs in the browser, under the name `RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT` picks it by. */
interface LocalPoint {
    readonly name: string;
    readonly description: string;
    readonly parameters: PublicationWorkloadParameters;
}

/** What one agent's recipe left behind: the history it ran under and the result of each of its commands. */
interface AgentRecipeRun {
    readonly agentId: string;
    readonly recipeId: string | undefined;
    readonly eventHistoryMode: ApiJsonValue | undefined;
    readonly results: readonly RallarBlackBoxTestResult[];
}

const SECOND_ROOM_GROUP = { ...HETZNER_DISTRIBUTED_MANIFEST_GROUP, groupId: 'hetzner-headless-room-2' };

/** One room of one publisher and two subscribers on rtc: 60 live frames 500 ms apart. */
const ONE_ROOM_PARAMETERS: PublicationWorkloadParameters = {
    groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
    participantCount: 3,
    publisherCount: 1,
    carrier: 'rtc',
    publishIntervalMs: 500,
    windowMs: 30_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: 256,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    loss: { kind: 'none' },
    churn: { kind: 'none' },
    topic: { kind: 'room' },
    lateness: { kind: 'not-measured' }
};

/** The one-room point with its publisher's lateness measured. */
const ONE_ROOM_LATENESS_PARAMETERS: PublicationWorkloadParameters = {
    ...ONE_ROOM_PARAMETERS,
    lateness: { kind: 'measured' }
};

/**
 * One room of five on the granted topic on rtc: one publisher, two subscribed members, one member that holds subscribe
 * and never subscribes, and one that holds no grant; 60 live frames 500 ms apart.
 */
const GRANTED_ONE_ROOM_PARAMETERS: PublicationWorkloadParameters = {
    groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
    participantCount: 5,
    publisherCount: 1,
    carrier: 'rtc',
    publishIntervalMs: 500,
    windowMs: 30_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: 256,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    loss: { kind: 'none' },
    churn: { kind: 'none' },
    topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 },
    lateness: { kind: 'not-measured' }
};

/**
 * The family has no default, so every value is this proof's own choice. The second point's six agents are the most a
 * recorded 4-CPU run of the headless worker passed with (`docs/github-actions-black-box-headless-runbook.md`), and its
 * delivery level is the first hosted campaign's for several publishers
 * (`playground/alm/alm-first-hosted-campaign-targets.md`, section 2.3). The two loss points take the conformance lane's
 * seeded loss, a quarter from seed 7, whose first lost frames the lane already pins. The granted point is the one-room
 * point on the family's granted topic, in a room of five that holds one member of each kind the topic excludes. The
 * three lateness points are the one-room point with its lateness measured: at 500 ms, the cost of the diagnostics beside
 * `one-room`; at the 100 ms cadence; and at 50 ms, above it. The three game-frame points send payloads of the sizes the
 * games' own builders give: an AR Eye pose as its director republishes it, a Relic motion frame, and the AR Eye arena
 * snapshot of eight players at its once a second. The pose and the motion point take the game's rate as the cadence, 50
 * and 33 ms, and offer above it, 40 and 25 ms apart: a loop sleeps one interval after each send returns, so an offer at
 * the cadence's own interval would leave the lane idle between sends and no boundary would pace a frame. The motion
 * point runs on `rtc-with-ws-fallback`: the RTC carrier hands on 20 of a session's own sends a second, and over `rtc`
 * alone it refused the rest of the 28 a second this cadence admits, in three runs of three. The sizes are the games';
 * the carriage is the family's own live publication, which is not how a game sends a pose or a motion frame.
 */
const LOCAL_POINTS: readonly LocalPoint[] = [
    {
        name: 'one-room',
        description: 'One room of one publisher and two subscribers: 60 live frames 500 ms apart on rtc.',
        parameters: ONE_ROOM_PARAMETERS
    },
    {
        name: 'two-rooms',
        description:
            'Two rooms of two publishers and one subscriber each: 30 live frames a publisher 500 ms apart on rtc.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP, SECOND_ROOM_GROUP],
            participantCount: 3,
            publisherCount: 2,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 15_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.9,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            loss: { kind: 'none' },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            lateness: { kind: 'not-measured' }
        }
    },
    {
        name: 'one-room-ws-loss',
        description: 'The one-room point on ws under a seeded quarter loss: seed 7 drops 18 of the 60 frames.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'ws',
            publishIntervalMs: 500,
            windowMs: 30_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            // Over ws the seed decides which frames are lost, so the expectation is exact: every frame is admitted,
            // and each subscriber gets exactly the 42 the loss lets pass.
            minReceiveRatio: 1,
            minSendSuccessRatio: 1,
            readyTimeoutMs: 45_000,
            loss: { kind: 'seeded', ratio: 0.25, seed: 7 },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            lateness: { kind: 'not-measured' }
        }
    },
    {
        name: 'one-room-rtc-loss',
        description: 'The one-room point on rtc under a seeded quarter loss: a refused send is sent again.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 30_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            // The family's band for a loaded machine, not a loss allowance: a product that stopped resubmitting a
            // refused frame would, by the seed's own draws, lose at least 18 of its 120 sends and fail it; no run has
            // shown this.
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            loss: { kind: 'seeded', ratio: 0.25, seed: 7 },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            lateness: { kind: 'not-measured' }
        }
    },
    {
        name: 'one-room-churn',
        description: 'One room of three on rtc for 45 s: one subscriber leaves after 6 s and rejoins 3 s later, twice.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 45_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            loss: { kind: 'none' },
            churn: {
                kind: 'cycles',
                of: 'membership',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            },
            topic: { kind: 'room' },
            lateness: { kind: 'not-measured' }
        }
    },
    {
        name: 'six-agent-churn',
        description: 'One room of one publisher and five subscribers for 45 s, two of which leave and rejoin twice.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 6,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 45_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            loss: { kind: 'none' },
            churn: {
                kind: 'cycles',
                of: 'membership',
                churnersPerRoom: 2,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            },
            topic: { kind: 'room' },
            lateness: { kind: 'not-measured' }
        }
    },
    {
        name: 'granted-one-room',
        description:
            'One room of five on the granted topic on rtc: one publisher, two subscribed members, one member ' +
            'that holds subscribe and never subscribes, one that holds no grant; 60 live frames 500 ms apart.',
        parameters: GRANTED_ONE_ROOM_PARAMETERS
    },
    {
        name: 'granted-subscription-churn',
        description:
            'The granted-one-room room on rtc for 45 s: one of its two subscribers unsubscribes after 6 s and ' +
            'subscribes again 3 s later, twice.',
        parameters: {
            ...GRANTED_ONE_ROOM_PARAMETERS,
            windowMs: 45_000,
            churn: {
                kind: 'cycles',
                of: 'subscription',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            }
        }
    },
    {
        name: 'granted-subscription-churn-ws',
        description: 'The granted-subscription-churn point on ws.',
        parameters: {
            ...GRANTED_ONE_ROOM_PARAMETERS,
            carrier: 'ws',
            windowMs: 45_000,
            churn: {
                kind: 'cycles',
                of: 'subscription',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            }
        }
    },
    {
        name: 'one-room-lateness',
        description: 'The one-room point with its publisher\'s lateness measured: 60 live frames 500 ms apart on rtc.',
        parameters: ONE_ROOM_LATENESS_PARAMETERS
    },
    {
        name: 'one-room-at-cadence',
        description: 'The one-room point at its 100 ms cadence, its lateness measured: 300 live frames on rtc.',
        parameters: { ...ONE_ROOM_LATENESS_PARAMETERS, publishIntervalMs: 100 }
    },
    {
        name: 'one-room-above-cadence',
        description: 'The one-room point above its 100 ms cadence, its lateness measured: 600 live frames 50 ms apart.',
        parameters: { ...ONE_ROOM_LATENESS_PARAMETERS, publishIntervalMs: 50 }
    },
    {
        name: 'one-room-pose-frames',
        description:
            'AR Eye pose frames, 1,867 bytes, at the game\'s 20 Hz cadence: 750 live frames 40 ms apart on rtc.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            publishIntervalMs: 40,
            publication: { cadenceMs: 50, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.arEyeHunter.directorPlayerState.payloadBytes
        }
    },
    {
        name: 'one-room-motion-frames',
        description:
            'Relic motion frames, 464 bytes, at the game\'s 33 ms cadence: 1,200 live frames 25 ms apart, rtc then ws.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            carrier: 'rtc-with-ws-fallback',
            publishIntervalMs: 25,
            publication: { cadenceMs: 33, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.relicHunters.motion.payloadBytes
        }
    },
    {
        name: 'one-room-snapshot-frames',
        description: 'AR Eye arena snapshots of eight players, 21,084 bytes, once a second: 30 live frames on rtc.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            publishIntervalMs: 1_000,
            payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.arEyeHunter.directorSnapshot.payloadBytes
        }
    }
];

/** A subscriber's commands, a churner's among them, carry this prefix; its cycles' ids extend it. */
const SUBSCRIBER_COMMAND_PREFIX = toPublicationWorkloadCommandPrefix('subscriber');
const PUBLISHER_COMMAND_PREFIX = toPublicationWorkloadCommandPrefix('publisher');

/** The commands whose result values the figures record is read from. */
const RESULT_COMMAND_IDS = {
    publisherConnect: `${PUBLISHER_COMMAND_PREFIX}-connect`,
    publisherFrames: `${PUBLISHER_COMMAND_PREFIX}-frames`,
    publisherStats: `${PUBLISHER_COMMAND_PREFIX}-stats`,
    publisherLossRelease: `${PUBLISHER_COMMAND_PREFIX}-loss-release`,
    subscriberReceived: `${SUBSCRIBER_COMMAND_PREFIX}-received`
} as const;

/** Each role's last `stats`, read after its window. */
const STATS_COMMAND_IDS: Readonly<Record<PublicationWorkloadRoleKind, string>> = {
    publisher: RESULT_COMMAND_IDS.publisherStats,
    subscriber: `${SUBSCRIBER_COMMAND_PREFIX}-stats`,
    excluded: `${toPublicationWorkloadCommandPrefix('excluded')}-stats`
};

test('is asked for a point it holds', () => {
    test.skip(!isHeadlessFullStackOptedIn(), 'Opt-in standalone headless full-stack observation required');
    expect(
        LOCAL_POINTS.map(({ name }) => name),
        'RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT names a point of this proof'
    ).toContain(process.env.RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT);
});

// One point a Playwright run: every launch gives the same users, `controller-01` onward, a new password, so the API
// must be new to the point. The terminal wait is the manifest's own terminal timeout, and the harness abort, the owned
// worker's idle exit and the test's limit are derived from it.
for (const point of LOCAL_POINTS) {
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
        const created = createPublicationWorkloadRecipes(point.parameters).fold((issues) => {
            throw new Error(`The ${point.name} point is no point of the family: ${JSON.stringify(issues)}`);
        }, (valid) => valid);
        const credentials = createOwnedHeadlessWorkerCredentials(computeAgentCount(created));
        const recipes = point.parameters.topic.kind === 'granted'
            ? resolvePublicationWorkloadPrincipals(
                created,
                toRoomPrincipalIds(await registerAgentPrincipals(credentials), point.parameters.participantCount)
            )
            : created;
        const artifactDir = testInfo.outputPath('observation');
        const manifestPath = path.join(artifactDir, 'source-manifest.json');
        const manifest = createLocalPointManifest(point, recipes, manifestPath);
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
            const distributed = await readNativeDistributedRun(artifactDir);
            expect(distributed.state, 'The run passed').toBe('passed');

            const agentRuns = await readAgentRecipeRuns(
                artifactDir,
                distributed.commandLinks.filter((link) => link.phase === 'start')
            );
            const eventRows = await readEventRows(artifactDir);
            const figures = toPublicationWorkloadFigures({
                parameters: point.parameters,
                rooms: recipes.rooms.map((room) =>
                    toRoomResults({ room, agentRuns, eventRows, parameters: point.parameters })
                )
            });
            const figuresPath = testInfo.outputPath('publication-workload-figures.json');
            await writeFile(figuresPath, `${JSON.stringify(figures.right ?? { issues: figures.left }, null, 2)}\n`);
            await testInfo.attach('publication-workload-figures.json', {
                path: figuresPath,
                contentType: 'application/json'
            });

            expect(
                figures.right,
                `The run gives a figures record; issues: ${(figures.left ?? []).join('; ')}; the agents ran ${
                    agentRuns.map((run) => `${run.agentId}: ${run.recipeId}`).join(', ')
                }`
            ).toBeDefined();
            expectPointFigures(figures.right!);
            expectLossFigures(figures.right!);
            expectChurnFigures(figures.right!);
            expectExclusionFigures(figures.right!);
            expectLatenessFigures(figures.right!);
            expectAgentPages(recipes, agentRuns);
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
 * subscriber received enough of its room's frames and no more than them, with an age for each; and each delivered
 * figure covers exactly its subscribers. No latency level, no percentile and no rate is asserted.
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
        for (const { agentId, observed, unrecordedSamples, sampleAgeMs } of room.subscribers) {
            expect(observed, `${agentId} received enough of the frames of ${roomName}`).toBeGreaterThanOrEqual(
                plan.minExpectedInboundMessages
            );
            expect(observed, `${agentId} received no more messages than ${roomName} has frames`).toBeLessThanOrEqual(
                plan.maxInboundMessages
            );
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
 * Under a seeded loss each publisher's fault dropped a send, and over `ws` each subscriber observed exactly what its
 * room's publishers admitted less what their faults dropped: two measured counts, so the proof holds whatever frames
 * the stage handed on. A point with no loss is held to nothing here.
 */
function expectLossFigures(figures: PublicationWorkloadFigures): void {
    const { configured: { parameters }, measured } = figures;
    if (parameters.loss.kind !== 'seeded') {
        return;
    }
    for (const [index, room] of measured.rooms.entries()) {
        for (const { agentId, droppedSends } of room.publishers) {
            expect(droppedSends, `The fault of ${agentId} dropped at least one send`).toBeGreaterThanOrEqual(1);
        }
        if (parameters.carrier === 'ws') {
            const { admittedFrames, droppedSends } = room.published;
            const passedFrames = droppedSends === null ? undefined : admittedFrames - droppedSends;
            for (const { agentId, observed } of room.subscribers) {
                expect(
                    observed,
                    `${agentId} observed what the publishers of room ${
                        index + 1
                    } admitted less what their faults dropped`
                ).toBe(passedFrames);
            }
        }
    }
}

/**
 * Every subscriber page, a churner's too, logged each frame once; a churner got enough of the frames it was owed: those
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
        for (const { agentId, duplicateArrivals } of [...room.subscribers, ...room.churners]) {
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
 * staged enough of its frames and settled every one it staged, and each subscriber observed enough of the frames its
 * room's stages admitted and no more: two measured counts, since what the stages admit there depends on lateness. No
 * lateness, no opportunity count against the grid, no percentile and no rate is asserted.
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
        if (plan.offer === 'at-or-above-cadence') {
            const { admittedFrames } = room.published;
            for (const { agentId, observed } of room.subscribers) {
                expect(
                    observed,
                    `${agentId} observed enough of the ${admittedFrames} frames its room's stages admitted`
                )
                    .toBeGreaterThanOrEqual(
                        computePublicationWorkloadMinimumCount(admittedFrames, parameters.minReceiveRatio)
                    );
                expect(observed, `${agentId} observed no more than its room's stages admitted`)
                    .toBeLessThanOrEqual(admittedFrames);
            }
        }
    }
}

/**
 * A granted point's owner grants each agent by its principal, which exists only once the agent's user does. So each
 * user is registered here, under the password its agent then signs in with; the agent's own registration finds the
 * user and signs in as it.
 */
async function registerAgentPrincipals(
    credentials: readonly OwnedHeadlessWorkerCredential[]
): Promise<readonly string[]> {
    const principalIds: string[] = [];
    for (const credential of credentials) {
        const response = await fetch(
            `${readFullStackApiBaseUrl()}/api/auth/register/requests/publication-workload-register-${uniqueSuffix()}`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(credential)
            }
        );
        expect(response.status, `The API registers ${credential.username}`).toBe(201);
        const clientId = decodeNonBlankText(decodeRecord(await response.json()).clientId);
        expect(clientId, `The API names the principal of ${credential.username}`).toBeDefined();
        principalIds.push(clientId!);
    }
    return principalIds;
}

/** The agents are handed out room by room, so room `r` holds the `r`-th run of `participantCount` of them. */
function toRoomPrincipalIds(
    principalIds: readonly string[],
    participantCount: number
): readonly (readonly string[])[] {
    return Array.from(
        { length: principalIds.length / participantCount },
        (_, room) => principalIds.slice(room * participantCount, (room + 1) * participantCount)
    );
}

/**
 * A page that dropped events would under-count, and a page the product held over its volatile budget would have refused
 * frames the point's level then blames on delivery.
 */
function expectAgentPages(recipes: PublicationWorkloadRecipes, agentRuns: readonly AgentRecipeRun[]): void {
    const roles = recipes.rooms.flatMap((room) => room.roles);
    for (const run of agentRuns) {
        const role = roles.find(({ recipe }) => recipe.recipeId === run.recipeId);
        expect(role, `${run.agentId} ran a recipe of the point, and ran ${run.recipeId}`).toBeDefined();
        expect(run.eventHistoryMode, `${run.agentId} ran its recipe on a full event history`).toBe('full');
        expect(
            readResultValue(run, STATS_COMMAND_IDS[role!.kind]),
            `The page of ${run.agentId} kept every event, its event capture has no gap, and it was never overloaded`
        ).toMatchObject({
            eventHistory: { policy: { mode: 'full' }, evictedEvents: 0, capture: { status: 'continuous' } },
            rallar: { alm: { overloaded: false } }
        });
    }
}

interface RoomResultsInput {
    readonly room: PublicationWorkloadRoomRecipes;
    readonly agentRuns: readonly AgentRecipeRun[];
    /** Every row of the recorder's `events.jsonl`. */
    readonly eventRows: readonly ApiJsonValue[];
    readonly parameters: PublicationWorkloadParameters;
}

/**
 * A room's results are those of the agents that ran one of the room's own recipes. A recipe's id holds its room, so no
 * agent's results reach two rooms. A subscriber's copies are its own rows of `events.jsonl`, and a churner's cycles
 * are its cycle results whole: their start and end time the cycle. A publisher of a point that measures its lateness
 * gives `events.jsonl` whole, from which the record reads its page's own diagnostics.
 */
function toRoomResults(input: RoomResultsInput): PublicationWorkloadRoomResults {
    const { room, agentRuns, eventRows, parameters } = input;
    const runsOf = (roles: readonly PublicationWorkloadRecipeRole[]): readonly AgentRecipeRun[] =>
        agentRuns.filter((run) =>
            room.roles.some((role) => roles.includes(role.role) && role.recipe.recipeId === run.recipeId)
        );
    const toSubscriber = (run: AgentRecipeRun) => ({
        agentId: run.agentId,
        received: readResultValue(run, RESULT_COMMAND_IDS.subscriberReceived),
        arrivals: resolvePublicationWorkloadArrivalRows(eventRows, run.agentId)
    });
    const cycleCount = parameters.churn.kind === 'cycles' ? parameters.churn.cycleCount : 0;
    const churnOf = parameters.churn.kind === 'cycles' ? parameters.churn.of : 'membership';
    return {
        group: room.group,
        publishers: runsOf(['publisher', 'joining-publisher']).map((run) => ({
            agentId: run.agentId,
            connect: readResultValue(run, RESULT_COMMAND_IDS.publisherConnect),
            loop: readResultValue(run, RESULT_COMMAND_IDS.publisherFrames),
            stats: readResultValue(run, RESULT_COMMAND_IDS.publisherStats),
            lossRelease: readResultValue(run, RESULT_COMMAND_IDS.publisherLossRelease),
            eventRows: parameters.lateness.kind === 'measured' ? eventRows : undefined
        })),
        subscribers: runsOf(['subscriber']).map(toSubscriber),
        churners: runsOf(['churning-subscriber']).map((run) => ({
            ...toSubscriber(run),
            cycles: Array.from({ length: cycleCount }, (_, index) => {
                const ids = toPublicationWorkloadChurnerCycleCommandIds(SUBSCRIBER_COMMAND_PREFIX, index + 1, churnOf);
                return {
                    leave: readResult(run, ids.leave),
                    rejoin: readResult(run, ids.rejoin),
                    ready: readResult(run, ids.ready)
                };
            })
        })),
        excluded: PUBLICATION_WORKLOAD_EXCLUDED_ROLES.flatMap((role) =>
            runsOf([role]).map((run) => ({ agentId: run.agentId, role, eventRows }))
        )
    };
}

/**
 * A role-map manifest whose roles are the recipe ids: each recipe runs on its own agents and on no other. The entry's
 * own pattern gives every agent every recipe and names no role, so the roles are written here. The entry names no event
 * history of its own: a manifest's history replaces the `full` one a subscriber's recipe asks for. A control run holds
 * a barrier id once, so each run of the test is a control run of its own.
 */
function createLocalPointManifest(
    point: LocalPoint,
    recipes: PublicationWorkloadRecipes,
    filePath: string
): RallarBlackBoxDistributedRunManifest {
    const runId = `publication-workload-${uniqueSuffix()}`;
    const roles = recipes.rooms.flatMap((room) => room.roles);
    const agentCount = computeAgentCount(recipes);
    const entry = createBudgetedManifestEntry({
        filePath,
        title: `Publication workload ${point.name} local point`,
        description: point.description,
        distributedRunId: `${runId}-${point.name}`,
        recipes: roles.map((role) => role.recipe),
        agentCount,
        profiles: ['alm', 'messages.rtc', 'publication-workload', point.name],
        live: true,
        targetAgentIds: toControllerAgentIds(agentCount),
        targetPolicyMode: 'role-map',
        rolePattern: 'all-agents',
        mainline: false,
        diagnostic: false,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: { family: 'publication-workload', point: point.name }
    });
    return {
        ...entry.manifest,
        controlRunId: runId,
        recipes: entry.manifest.recipes.map((selection) => ({ ...selection, role: selection.recipeId })),
        targetPolicy: { mode: 'role-map', roles: toAgentIdsByRecipeId(roles), expectedParticipantCount: agentCount }
    };
}

/**
 * The agents are handed out in the order the rooms and their roles come, so the run's first agent writes the first
 * room's group.
 */
function toAgentIdsByRecipeId(
    roles: readonly PublicationWorkloadRoleRecipe[]
): Readonly<Record<string, readonly string[]>> {
    const agentIds = toControllerAgentIds(computeSum(roles.map((role) => role.agentCount)));
    return Object.fromEntries(roles.map((role, index) => {
        const firstAgent = computeSum(roles.slice(0, index).map((earlier) => earlier.agentCount));
        return [role.recipe.recipeId, agentIds.slice(firstAgent, firstAgent + role.agentCount)];
    }));
}

/** The agents of every room together, each running one recipe. */
function computeAgentCount(recipes: PublicationWorkloadRecipes): number {
    return computeSum(recipes.rooms.flatMap((room) => room.roles.map((role) => role.agentCount)));
}

function computeSum(counts: readonly number[]): number {
    return counts.reduce((sum, count) => sum + count, 0);
}

/**
 * Read from the recorder's `results.jsonl`, where an agent's start row keeps the result of its recipe whole under
 * `fullResult`: the control run's own snapshot keeps a recipe's results without their values.
 */
async function readAgentRecipeRuns(
    artifactDir: string,
    starts: readonly ControlDistributedRunCommandLink[]
): Promise<readonly AgentRecipeRun[]> {
    const rows = (await readFile(path.join(artifactDir, 'results.jsonl'), 'utf8')).split('\n').filter(Boolean)
        .map((row) => decodeRecord(JSON.parse(row)));
    return starts.map((start) => {
        const row = rows.findLast((entry) => entry.agentId === start.agentId && entry.commandId === start.commandId);
        const startRow = `the row of ${start.agentId} for its start command ${start.commandId}`;
        expect(row, `results.jsonl holds ${startRow}`).toBeDefined();
        expect(row?.fullResult, `A fullResult is on ${startRow}`).toBeTruthy();
        const recipeRun = decodeRecord(decodeRecord(row?.fullResult).value);
        return {
            agentId: start.agentId,
            recipeId: start.recipeId,
            eventHistoryMode: decodeJsonValue(decodeRecord(decodeRecord(recipeRun.invocation).eventHistory).mode),
            results: (Array.isArray(recipeRun.results) ? recipeRun.results : []).flatMap((result) =>
                decodeRallarBlackBoxTestResult(result).fold(() => [], (decoded) => [decoded])
            )
        };
    });
}

/** Absent when the agent's recipe ran no such command, or its result holds no value. */
function readResultValue(run: AgentRecipeRun, commandId: string): ApiJsonValue | undefined {
    return decodeJsonValue(run.results.find((result) => result.commandId === commandId)?.value);
}

/** The whole result, with its start and end; absent when the agent's recipe ran no such command. */
function readResult(run: AgentRecipeRun, commandId: string): ApiJsonValue | undefined {
    return decodeJsonValue(run.results.find((result) => result.commandId === commandId));
}

/** The recorder's `events.jsonl`: one JSON event a line, every agent's together. */
async function readEventRows(artifactDir: string): Promise<readonly ApiJsonValue[]> {
    return (await readFile(path.join(artifactDir, 'events.jsonl'), 'utf8')).split('\n').filter(Boolean)
        .map((row) => decodeJsonValue(JSON.parse(row)) ?? null);
}
