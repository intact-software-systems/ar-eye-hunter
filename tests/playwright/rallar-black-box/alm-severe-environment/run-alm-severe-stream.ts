import type { APIRequestContext } from '@playwright/test';

// Declares the runtime a black-box page puts on its window.
import type {} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import { createDefaultElapsedTimers, createDefaultTimers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import type { AlmConformanceRole } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AlmLaneNetworkRelays } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { PublicationWorkloadRoomRecipes } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { AlmSevereRunEvidence } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    type AlmSeverePlayerRole
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';
import { isAlmSevereRecipeEnd } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-agent-runs.ts';
import {
    decodeAlmSeverePageEvents,
    type AlmSeverePageEvent
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-page-events.ts';
import type { AlmSevereRunParameters } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';
import {
    runAlmSeverePhases,
    toAlmSeverePhaseTraffic,
    type AlmSeverePhaseRun
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/run-alm-severe-phases.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import {
    computeDistributedRunPassedWaitMs,
    waitForDistributedState
} from '../distributed-recipes/distributed-control.ts';
import { createDistributedRun, mutateDistributedRun } from '../distributed-run-requests.ts';
import type { AgentRun } from '../full-stack-agent-run.ts';
import { readBrowserAuthSession, type TwoAgentRunParticipant } from '../full-stack-helpers.ts';

import { readRunEventRows, RunEventTail } from './run-journal.ts';
import { startRoomReadings } from './start-room-readings.ts';

export interface RunAlmSevereStreamInput {
    readonly parameters: AlmSevereRunParameters;
    readonly request: APIRequestContext;
    /** The lane's three pages, open and in no room yet. */
    readonly run: AgentRun;
    readonly manifest: RallarBlackBoxDistributedRunManifest;
    readonly relays: AlmLaneNetworkRelays;
    readonly apiListenBaseUrl: string;
}

export interface AlmSevereStreamRun {
    readonly evidence: AlmSevereRunEvidence;
    readonly applied: AlmSeverePhaseRun['applied'];
    readonly traffic: AlmSeverePhaseRun['traffic'];
}

/** The lane's role whose page plays each player: the labels of the datagram relay's links are these. */
export const ALM_SEVERE_PLAYER_LANE_ROLES: Readonly<Record<AlmSeverePlayerRole, AlmConformanceRole>> = {
    publisher: 'sender',
    'joining-publisher': 'receiver',
    subscriber: 'recipient-b'
};

/** Three pages sign in, join one room and settle on a layout; a loaded machine took under a minute. */
const STREAM_START_TIMEOUT_MS = 180_000;
const STREAM_START_POLL_MS = 250;
const RECIPE_END_POLL_MS = 1000;
/** Only a staged run waits for acknowledgements this long, and this run starts without a stage. */
const ACK_TIMEOUT_MS = 10_000;
const SEND_STARTED_TOPIC = 'rallar.browser.messages.send_started';
const REJOIN_TOPIC_PREFIX = 'rallar.browser.rejoin.';
const RECIPE_RUN_KIND = 'recipe.run';

/** Runs the stream's recipes on the open pages as one distributed run, with the condition applied to it meanwhile. */
export async function runAlmSevereStream(input: RunAlmSevereStreamInput): Promise<AlmSevereStreamRun> {
    const { parameters, request, run, manifest, relays } = input;
    const agents = toPlayerAgents(run);
    const journal = { recorderDirectory: parameters.recorderDirectory, runId: run.runId };
    const events = new RunEventTail(journal);
    const roomReadings = startRoomReadings({
        request,
        apiListenBaseUrl: input.apiListenBaseUrl,
        group: manifest.group,
        session: await readBrowserAuthSession(agents.subscriber.page)
    });
    try {
        await createDistributedRun(request, manifest);
        await mutateDistributedRun(request, manifest.distributedRunId, 'start');
        const phaseRun = await runAlmSeverePhases({
            parameters,
            relays,
            timers: createDefaultElapsedTimers(),
            nowEpochMs: () => Date.now(),
            streamStartedAtEpochMs: await waitForStreamStart(events, agents),
            networkReturned: async () => await resumeGivenUpPages(events, agents)
        });
        await waitForRecipeEnds(events, agents, computeDistributedRunPassedWaitMs(manifest));
        return {
            evidence: {
                phases: phaseRun.phases,
                networkReturnedAtEpochMs: phaseRun.networkReturnedAtEpochMs,
                agentIds: toPlayerRecord((role) => agents[role].agentId),
                roomReadings: roomReadings.readings,
                eventRows: await readRunEventRows(journal)
            },
            applied: phaseRun.applied,
            traffic: [...phaseRun.traffic, toAlmSeverePhaseTraffic('tail', [relays.getTraffic()])]
        };
    }
    finally {
        await roomReadings.stop();
    }
}

/** The room's recipes on the lane's pages as one distributed run, which its barriers need. */
export function toAlmSevereStreamManifest(
    run: Pick<AgentRun, 'runId' | 'agents'>,
    room: PublicationWorkloadRoomRecipes
): RallarBlackBoxDistributedRunManifest {
    const agents = toPlayerAgents(run);
    const recipes = room.roles.map(({ role, recipe }) => {
        const player = ALM_SEVERE_PLAYER_ROLES.find((candidate) => candidate === role);
        if (player === undefined) {
            throw new Error(`The profile has no player for the ${role} recipe.`);
        }
        return { player, recipe };
    });
    return {
        schemaVersion: 1,
        distributedRunId: `${run.runId}-stream`,
        controlRunId: run.runId,
        group: room.group,
        recipes: recipes.map(({ player, recipe }) => ({
            recipeId: recipe.recipeId,
            recipe,
            role: player,
            variables: {}
        })),
        targetPolicy: { mode: 'selected-agents', agentIds: recipes.map(({ player }) => agents[player].agentId) },
        variables: {},
        roleAssignments: recipes.map(({ player }) => ({
            role: player,
            agentId: agents[player].agentId,
            recipeIds: [],
            variables: {}
        })),
        ackTimeoutMs: ACK_TIMEOUT_MS,
        barrier: { enabled: false },
        groupAssertions: [],
        metadata: {},
        startMode: 'manual'
    };
}

function toPlayerAgents(
    { agents }: Pick<AgentRun, 'agents'>
): Readonly<Record<AlmSeverePlayerRole, TwoAgentRunParticipant>> {
    return toPlayerRecord((role) => {
        const agent = agents.get(ALM_SEVERE_PLAYER_LANE_ROLES[role]);
        if (agent === undefined) {
            throw new Error(`No page was opened for the ${role}.`);
        }
        return agent;
    });
}

function toPlayerRecord<T>(toValue: (role: AlmSeverePlayerRole) => T): Readonly<Record<AlmSeverePlayerRole, T>> {
    return {
        publisher: toValue('publisher'),
        'joining-publisher': toValue('joining-publisher'),
        subscriber: toValue('subscriber')
    };
}

/** The first send of the publisher that started last. */
async function waitForStreamStart(events: RunEventTail, agents: ReturnType<typeof toPlayerAgents>): Promise<number> {
    const publisherIds = [agents.publisher.agentId, agents['joining-publisher'].agentId];
    const firstSends = new Map<string, number>();
    const timers = createDefaultTimers();
    const started = await readUntil({
        timers,
        intervalMs: STREAM_START_POLL_MS,
        deadlineAtMs: timers.nowMs() + STREAM_START_TIMEOUT_MS,
        read: async () => {
            for (const { agentId, atEpochMs } of await readNewEvents(events, SEND_STARTED_TOPIC)) {
                firstSends.set(agentId, firstSends.get(agentId) ?? atEpochMs);
            }
            return publisherIds.flatMap((agentId) => firstSends.get(agentId) ?? []);
        },
        accept: (starts) => starts.length === publisherIds.length
    });
    if (started.kind === 'timed-out') {
        throw new Error(`Not every publisher sent a message within ${STREAM_START_TIMEOUT_MS} ms.`);
    }
    return Math.max(...started.value);
}

/** The player presses reconnect on each page whose own way back ended without a connection. */
async function resumeGivenUpPages(
    events: RunEventTail,
    agents: ReturnType<typeof toPlayerAgents>
): Promise<void> {
    const steps = await readNewEvents(events, REJOIN_TOPIC_PREFIX);
    const givenUp = Object.values(agents).filter(({ agentId }) =>
        steps.findLast((step) =>
            step.agentId === agentId && ['gave_up', 'connected'].some((name) => step.topic.endsWith(`.${name}`))
        )?.topic.endsWith('.gave_up') === true
    );
    await Promise.all(givenUp.map(async ({ page }) =>
        await page.evaluate(async () => {
            if (window.__blackBoxRallar === undefined) {
                throw new Error('The page has no black-box runtime to resume.');
            }
            await window.__blackBoxRallar.resumeConnection();
        })
    ));
}

/** A page's recipe ends in its log whatever the control server made of its result; how it ended is the decoder's. */
async function waitForRecipeEnds(
    events: RunEventTail,
    agents: ReturnType<typeof toPlayerAgents>,
    timeoutMs: number
): Promise<void> {
    const ended = new Set<string>();
    const agentIds = Object.values(agents).map(({ agentId }) => agentId);
    const timers = createDefaultTimers();
    const outcome = await readUntil({
        timers,
        intervalMs: RECIPE_END_POLL_MS,
        deadlineAtMs: timers.nowMs() + timeoutMs,
        read: async () => {
            (await readNewEvents(events, RECIPE_RUN_KIND)).filter(isAlmSevereRecipeEnd)
                .forEach(({ agentId }) => ended.add(agentId));
            return agentIds.filter((agentId) => !ended.has(agentId));
        },
        accept: (running) => running.length === 0
    });
    if (outcome.kind === 'timed-out') {
        throw new Error(`Not every page's recipe ended within ${timeoutMs} ms.`);
    }
}

async function readNewEvents(events: RunEventTail, text: string): Promise<readonly AlmSeverePageEvent[]> {
    return decodeAlmSeverePageEvents(await events.readNewRows(text)).filter(({ topic }) =>
        text === RECIPE_RUN_KIND || topic.startsWith(text)
    );
}
