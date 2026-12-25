import type { APIRequestContext } from '@playwright/test';

// Declares the runtime a black-box page puts on its window.
import type {} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import { createDefaultElapsedTimers, createDefaultTimers } from '@shared/resilience/timers.ts';

import type { AlmConformanceRole } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AlmLaneNetworkRelays } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { PublicationWorkloadRoomRecipes } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import { toAlmSeverePhaseTraffic } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-phase-traffic.ts';
import type { AlmSevereRunEvidence } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    createAlmSeverePhaseEndReadings,
    type AlmSeverePhaseEndReadings
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-phase-end-readings.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    type AlmSeverePlayerRole
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';
import type { AlmSevereRunParameters } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';
import { resumeAlmSevereGivenUpPages } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/resume-alm-severe-given-up-pages.ts';
import {
    runAlmSeverePhases,
    type AlmSeverePhaseRun
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/run-alm-severe-phases.ts';
import {
    waitForAlmSevereRecipeEnds,
    waitForAlmSevereStreamStart
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/wait-for-alm-severe-pages.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import { computeDistributedRunPassedWaitMs } from '../distributed-recipes/distributed-control.ts';
import { createDistributedRun, mutateDistributedRun } from '../distributed-run-requests.ts';
import type { AgentRun } from '../full-stack-agent-run.ts';
import { readBrowserAuthSession, type TwoAgentRunParticipant } from '../full-stack-helpers.ts';

import { readApiMode } from './read-api-mode.ts';
import { readServerResends } from './read-server-resends.ts';
import {
    readRunEventRows,
    RunEventTail,
    startRunEventReadings,
    toRunEventsPath,
    type RunEventReadings
} from './run-journal.ts';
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
    /** The database the API that ran the stream answered it runs on. */
    readonly apiMode: string;
    readonly evidence: AlmSevereRunEvidence;
    readonly applied: AlmSeverePhaseRun['applied'];
    /** Of every phase, from the set-up to the tail. */
    readonly traffic: AlmSeverePhaseRun['traffic'];
    readonly relaysAtEnd: AlmLaneNetworkRelayTraffic;
    /** Where the rows of the evidence were read from. */
    readonly journalPath: string;
}

type PlayerAgents = Readonly<Record<AlmSeverePlayerRole, TwoAgentRunParticipant>>;

/** The lane's role whose page plays each player: the labels of the datagram relay's links are these. */
const PLAYER_LANE_ROLES: Readonly<Record<AlmSeverePlayerRole, AlmConformanceRole>> = {
    publisher: 'sender',
    'joining-publisher': 'receiver',
    subscriber: 'recipient-b'
};

/** Signs in as bob, whom the lane's API names an administrator, on either database; the reads of the server take such a session. */
const ADMIN_PLAYER: AlmSeverePlayerRole = 'joining-publisher';

/** Three pages sign in, join one room and settle on a layout; a loaded machine took under a minute. */
const STREAM_START_TIMEOUT_MS = 180_000;
/** Only a staged run waits for acknowledgements this long, and this run starts without a stage. */
const ACK_TIMEOUT_MS = 10_000;

/**
 * Runs the stream's recipes on the open pages as one distributed run, with the condition applied to it meanwhile. The
 * journal is loaded whole only once nothing of the run is left to measure: that takes seconds of this process, which
 * holds the relays.
 */
export async function runAlmSevereStream(input: RunAlmSevereStreamInput): Promise<AlmSevereStreamRun> {
    const agents = toPlayerAgents(input.run);
    const agentIds = toPlayerRecord((role) => agents[role].agentId);
    const journal = { recorderDirectory: input.parameters.recorderDirectory, runId: input.run.runId };
    const { request, manifest: { group }, apiListenBaseUrl } = input;
    const session = await readBrowserAuthSession(agents.subscriber.page);
    const adminSession = await readBrowserAuthSession(agents[ADMIN_PLAYER].page);
    // Before the stream starts: the server counts its tables for this answer.
    const apiMode = await readApiMode({ request, apiListenBaseUrl, session: adminSession });
    const phaseEndReadings = createAlmSeverePhaseEndReadings({
        readLinkEstimates: async (playerId) => await readLinkEstimates(agents[playerId]),
        readServerResends: async () => await readServerResends({ request, apiListenBaseUrl, session: adminSession }),
        nowEpochMs: () => Date.now()
    });
    const events = startRunEventReadings(new RunEventTail(journal), agentIds);
    const roomReadings = startRoomReadings({ request, apiListenBaseUrl, group, session });
    const { phases, networkReturnedAtEpochMs, stalls, applied, traffic, relaysAtEnd } = await runPhasesOfStream(
        input,
        agents,
        { events, phaseEndReadings }
    ).finally(async () => await Promise.all([events.stop(), roomReadings.stop()]));
    return {
        apiMode,
        evidence: {
            phases,
            networkReturnedAtEpochMs,
            stalls,
            agentIds,
            roomReadings: roomReadings.readings,
            ...await phaseEndReadings.readAll(),
            eventRows: await readRunEventRows(journal)
        },
        applied,
        traffic: [...traffic, toAlmSeverePhaseTraffic('tail', [relaysAtEnd])],
        relaysAtEnd,
        journalPath: toRunEventsPath(journal)
    };
}

/** From the start of the recipes to the end of the last one's, when the relays are asked what they carried since. */
async function runPhasesOfStream(
    { parameters, request, manifest, relays }: RunAlmSevereStreamInput,
    agents: PlayerAgents,
    { events: { readWatch }, phaseEndReadings }: Readonly<{
        events: RunEventReadings;
        phaseEndReadings: AlmSeverePhaseEndReadings;
    }>
): Promise<AlmSeverePhaseRun & Pick<AlmSevereStreamRun, 'relaysAtEnd'>> {
    await createDistributedRun(request, manifest);
    await mutateDistributedRun(request, manifest.distributedRunId, 'start');
    const timers = createDefaultTimers();
    const device = await startDeviceTrial(agents);
    const started = await waitForAlmSevereStreamStart({ timers, readWatch }, STREAM_START_TIMEOUT_MS);
    const phaseRun = await runAlmSeverePhases({
        parameters,
        relays,
        timers: createDefaultElapsedTimers(),
        nowEpochMs: () => Date.now(),
        streamStartedAtEpochMs: started.fold((issues) => {
            throw new Error(`The stream did not start: ${issues.join('; ')}.`);
        }, (startedAtEpochMs) => startedAtEpochMs),
        phaseEnded: (phase) => { phaseEndReadings.startReads(phase); void device.phaseEnded(phase); },
        networkReturned: async (recoveryEndsAtEpochMs) =>
            process.env.TRIAL_NO_PRESS ? undefined : await resumeAlmSevereGivenUpPages({
                timers,
                readWatch,
                resume: async (playerId) => await resumePage(agents[playerId]),
                untilEpochMs: recoveryEndsAtEpochMs
            })
    });
    const recipesTimeoutMs = computeDistributedRunPassedWaitMs(manifest);
    const running = await waitForAlmSevereRecipeEnds({ timers, readWatch }, recipesTimeoutMs);
    if (running.length > 0) {
        throw new Error(`The recipe of ${running.join(', ')} did not end within ${recipesTimeoutMs} ms.`);
    }
    phaseEndReadings.startReads('tail');
    await device.write();
    return { ...phaseRun, relaysAtEnd: relays.getTraffic() };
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
): PlayerAgents {
    return toPlayerRecord((role) => {
        const agent = agents.get(PLAYER_LANE_ROLES[role]);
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

/** The player presses reconnect. */
async function resumePage({ page }: TwoAgentRunParticipant): Promise<void> {
    await page.evaluate(async () => {
        if (window.__blackBoxRallar === undefined) {
            throw new Error('The page has no black-box runtime to resume.');
        }
        await window.__blackBoxRallar.resumeConnection();
    });
}

/** The page answers from its memory: the read sends nothing over the network under test. */
async function readLinkEstimates(
    { page }: TwoAgentRunParticipant
): Promise<ALOutboundLinkEstimates.Figures | undefined> {
    return await page.evaluate(async () => {
        if (window.__blackBoxRallar === undefined) {
            throw new Error('The page has no black-box runtime to read.');
        }
        return await window.__blackBoxRallar.readLinkEstimates();
    });
}

async function startDeviceTrial(agents: any): Promise<any> {
    if (!process.env.TRIAL_OUT) { return { phaseEnded: async () => {}, write: async () => {} }; }
    const fs = await import('node:fs');
    const player = process.env.TRIAL_PLAYER ?? 'subscriber'; const rate = Number(process.env.TRIAL_RATE ?? 4); const frameMs = Number(process.env.TRIAL_FRAME_MS ?? 5);
    const marks: any[] = []; const pages: any = Object.fromEntries(Object.entries(agents).map(([k, v]: any) => [k, v.page]));
    for (const page of Object.values(pages) as any[]) {
        await page.evaluate((busyMs: number) => {
            const w = window as any; w.__dev = [];
            // Calibrated once, unthrottled: a fixed amount of work, so a slow device takes longer over it.
            const work = (n: number) => { let x = 0; for (let i = 0; i < n; i++) x += Math.sqrt(i); return x; };
            let n = 200000; for (let k = 0; k < 6; k++) { const t = performance.now(); work(n); n = Math.round(n * busyMs / Math.max(0.2, performance.now() - t)); }
            const frame = () => { if (n > 0 && busyMs > 0) work(n); requestAnimationFrame(frame); }; requestAnimationFrame(frame);
            let last = performance.now(); let sum = 0, c = 0, max = 0, at = Date.now();
            setInterval(() => { const now = performance.now(); const t = performance.now(); work(200000); const cost = performance.now() - t; const late = now - last - 100; last = now; sum += cost; c++; max = Math.max(max, late); if (Date.now() - at >= 1000) { w.__dev.push([at, Math.round(max), +(sum / c).toFixed(2), n]); at = Date.now(); sum = c = max = 0; } }, 100);
        }, frameMs);
    }
    const cdp = await pages[player].context().newCDPSession(pages[player]);
    const browser = pages[player].context().browser(); const b = await browser.newBrowserCDPSession();
    const procs = (await b.send('SystemInfo.getProcessInfo')).processInfo;
    return {
        phaseEnded: async (phase: string) => {
            if (phase === 'settled') { await cdp.send('Emulation.setCPUThrottlingRate', { rate }); }
            if (phase === 'bad') { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); }
            marks.push([phase, Date.now()]);
        },
        write: async () => {
            const loops: any = {}; for (const [k, p] of Object.entries(pages) as any[]) loops[k] = await p.evaluate(() => (window as any).__dev);
            fs.writeFileSync(process.env.TRIAL_OUT!, JSON.stringify({ player, rate, frameMs, marks, procs, loops }));
        }
    };
}
