import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { NarrowResendSetting } from '../../../../../packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';

import { runClosedLink, type ClosedLinkRecord } from '../closed-link/run-closed-link.ts';
import type { EdgeTrialPage } from '../edge-trial-contract.ts';
import { runEdgeTrialChurn } from '../run/run-edge-trial-churn.ts';
import type { EdgeTrialParticipant, EdgeTrialRun, EdgeTrialRunInput } from '../run/run-edge-trial.ts';
import { SimulatedNetwork } from './simulated-network.ts';
import {
    compileSimulatedPagePrograms,
    openSimulatedPage,
    type SimulatedPage,
    type SimulatedPagePrograms
} from './simulated-page.ts';
import { SimulatedPeerNetwork, type SimulatedPeerTimes } from './simulated-peer-connection.ts';
import { SimulatedRealm, type SimulatedGlobal } from './simulated-realm.ts';
import { SIMULATED_API_ORIGIN, SimulatedServer, type SimulatedApi } from './simulated-server.ts';
import { VirtualClock } from './virtual-clock.ts';

const STARTED_AT_MS = Date.UTC(2026, 0, 1);
const ENTER_TIMEOUT_MS = 60_000;
const ROOM_READY_TIMEOUT_MS = 120_000;
/** As the browser runs wait for the links of the last layout. */
const LINKS_OPEN_MS = 5_000;
const CONDITION_MARGIN_MS = 60_000;
const JOIN_WAVE = 5;
/** Joins and leaves can hold a closing up past the end of the sending; without them it goes on at once. */
const CLOSED_LINK_MARGIN_MS = 60_000;
const ROOM_ID = 'trial';

export interface RoomBenchInput extends
    Omit<
        EdgeTrialRunInput,
        | 'apiLogPath'
        | 'chromiumPath'
        | 'port'
        | 'profilePathPrefix'
        | 'lossShare'
        | 'cacheForgetShare'
        | 'slowStretch'
    > {
    readonly senders: 'every-page' | 'first-page';
    readonly narrowResend: NarrowResendSetting | undefined;
    readonly peerTimes: SimulatedPeerTimes;
    /** From the time a page is noted as gone until its tab is. A browser run reads the page in that time, and it still relays. */
    readonly tabCloseMs: number;
    /** Of each statement of the server's database, which runs them one after another. */
    readonly serverStatementMs: number;
    /** Where the bundled server is written. */
    readonly bundleDirectory: string;
}

/** What the run cost this machine, and `taskCount`, on which two runs of one seed agree. */
export interface RoomBenchCost {
    readonly formingMs: number;
    readonly runningMs: number;
    readonly peakMemoryBytes: number;
    readonly taskCount: number;
}

export interface SimulatedRoomRun {
    readonly run: EdgeTrialRun;
    readonly cost: RoomBenchCost;
}

export interface RoomBenchRun extends SimulatedRoomRun {
    /** What the server printed, its timing lines among them, as a browser run keeps it in its `.api.log`. */
    readonly serverLog: readonly string[];
}

interface OpenedPage {
    readonly name: string;
    readonly simulated: SimulatedPage;
}

interface PresentPlayer extends OpenedPage {
    readonly sessionId: string;
    readonly joinedAtMs: number;
    /** The start of the sending, or its own joining when that was later. */
    readonly measuredFromMs: number;
}

/**
 * One trial run without a browser. It follows the browser run step by step and draws from the seed in the same order,
 * and answers the same record, so the trial's judge reads either. A process makes one run: the server is loaded once.
 */
export async function runRoomBench(input: RoomBenchInput): Promise<RoomBenchRun> {
    const clock = new VirtualClock(STARTED_AT_MS);
    const serverLog: string[] = [];
    const [server, programs] = await Promise.all([
        SimulatedServer.start({
            ...input,
            realm: new SimulatedRealm('server', clock, input.seed),
            log: createServerLog(serverLog)
        }),
        compileSimulatedPagePrograms(input.arm, input.narrowResend)
    ]);
    return { ...await new SimulatedRoom(input, { clock, server, programs }).run(), serverLog };
}

export class SimulatedRoom {
    private readonly input: RoomBenchInput;
    private readonly clock: VirtualClock;
    private readonly server: SimulatedApi;
    private readonly programs: SimulatedPagePrograms;
    private readonly network: SimulatedNetwork;
    private readonly peers: SimulatedPeerNetwork;
    private readonly random: () => number;
    private readonly ended: EdgeTrialParticipant[] = [];
    private readonly failedJoins: string[] = [];
    private present: PresentPlayer[] = [];
    private opened = 0;
    /** Sessions that no churn closes. */
    private keptSessionIds: readonly string[] = [];
    private peakMemoryBytes = 0;
    /** A player who is in only after this sent nothing, so the run does without it, as with one that left at once. */
    private isSendingOver = false;
    /** Those that a running room waits for. */
    private readonly entering = new Set<OpenedPage>();

    constructor(
        input: RoomBenchInput,
        host: {
            readonly clock: VirtualClock;
            readonly server: SimulatedApi;
            readonly programs: SimulatedPagePrograms;
        }
    ) {
        this.input = input;
        this.clock = host.clock;
        this.server = host.server;
        this.programs = host.programs;
        this.network = new SimulatedNetwork(host.clock);
        // The other networks have delays of their own once the room has formed.
        if (input.condition === 'good') {
            this.network.takeMeasuredRoundTrips(input.seed);
        }
        this.peers = new SimulatedPeerNetwork(this.network, input.peerTimes);
        this.random = createSeededRandom(input.seed);
    }

    async run(): Promise<SimulatedRoomRun> {
        const { condition, seed, durationMs, drainMs } = this.input;
        const formingFromMs = performance.now();
        await this.formRoom();
        const runningFromMs = performance.now();
        this.network.startCondition(condition, seed, durationMs + drainMs + CONDITION_MARGIN_MS);
        const startedAtMs = this.clock.nowMs();
        this.present = this.present.map((player) => ({ ...player, measuredFromMs: startedAtMs }));
        this.present.forEach((player) => this.startSending(player));
        // Beside the churn, which moves the clock for both.
        const closing = this.closeLink(startedAtMs);
        await this.churnUntil(startedAtMs + durationMs);
        const closedLink = await this.clock.runUntilSettled(
            closing,
            CLOSED_LINK_MARGIN_MS + (this.input.closedLink?.holdMs ?? 0)
        );
        this.isSendingOver = true;
        this.present.forEach(({ simulated }) => simulated.page.stopSending());
        if (closedLink !== undefined) {
            this.getPage(closedLink.probePair.from).stopProbe();
        }
        const stoppedAtMs = this.clock.nowMs();
        await this.runUntil(stoppedAtMs + drainMs);
        this.entering.forEach(({ name }) => this.failedJoins.push(`${name} did not enter before the run ended`));
        this.present.forEach((player) =>
            this.ended.push(this.toEnded(player, { leftAtMs: undefined, endedAtMs: stoppedAtMs }))
        );
        return {
            run: {
                input: {
                    ...this.input,
                    apiLogPath: '',
                    chromiumPath: undefined,
                    port: 0,
                    profilePathPrefix: undefined,
                    lossShare: 0,
                    cacheForgetShare: 0,
                    slowStretch: undefined
                },
                startedAtMs,
                stoppedAtMs,
                participants: this.ended,
                failedJoins: this.failedJoins,
                load: [],
                slowPage: undefined,
                network: { condition, stalls: [], stretches: [], bypassIssues: [] },
                hostBusyShare: 0,
                closedLink
            },
            cost: {
                formingMs: runningFromMs - formingFromMs,
                runningMs: performance.now() - runningFromMs,
                peakMemoryBytes: this.peakMemoryBytes,
                taskCount: this.clock.taskCount
            }
        };
    }

    private async formRoom(): Promise<void> {
        this.present.push(await this.join());
        while (this.present.length < this.input.pageCount) {
            const wave = Math.min(JOIN_WAVE, this.input.pageCount - this.present.length);
            await this.clock.runUntilSettled(
                Promise.all(Array.from({ length: wave }, async () => {
                    this.present.push(await this.enter(this.openPage()));
                })),
                ENTER_TIMEOUT_MS
            );
        }
        const deadlineAtMs = this.clock.nowMs() + ROOM_READY_TIMEOUT_MS;
        while (
            !this.present.every(({ simulated }) => simulated.page.readActiveSessionCount() === this.input.pageCount)
        ) {
            if (this.clock.nowMs() > deadlineAtMs) {
                throw new Error('The simulated room did not form');
            }
            await this.runUntil(this.clock.nowMs() + 250);
        }
        await this.runUntil(this.clock.nowMs() + LINKS_OPEN_MS);
    }

    private async churnUntil(endAtMs: number): Promise<void> {
        await runEdgeTrialChurn({
            churnEveryMs: this.input.churnEveryMs,
            endAtMs,
            random: this.random,
            nowMs: () => this.clock.nowMs(),
            waitUntil: async (atMs) => await this.runUntil(atMs),
            // Any but the first, whose player owns the room.
            getLeavers: () => this.present.slice(1).filter(({ sessionId }) => !this.keptSessionIds.includes(sessionId)),
            leave: async (player) => this.leave(player),
            // Beside the next leave: in a large room players come faster than one has joined.
            join: async () => {
                void this.joinRunningRoom();
            }
        });
    }

    private async closeLink(startedAtMs: number): Promise<ClosedLinkRecord | undefined> {
        const plan = this.input.closedLink;
        return plan && await runClosedLink({
            plan,
            startedAtMs,
            nowMs: () => this.clock.nowMs(),
            waitUntil: async (atMs) => {
                await new Promise<void>((resolve) => this.clock.schedule(atMs - this.clock.nowMs(), resolve));
            },
            getPage: (sessionId) => this.getPage(sessionId),
            readLayout: async () => this.present[0]!.simulated.page.readLayout(),
            prepareCut: async ({ from, to }) =>
                this.network.createPageCut(this.getPlayer(from).name, this.getPlayer(to).name),
            keepPresent: (sessionIds) => {
                this.keptSessionIds = sessionIds;
            }
        });
    }

    private getPlayer(sessionId: string): PresentPlayer {
        return this.present.find((player) => player.sessionId === sessionId)!;
    }

    private getPage(sessionId: string): EdgeTrialPage {
        return this.getPlayer(sessionId).simulated.page;
    }

    private leave(player: PresentPlayer): void {
        this.present = this.present.filter((stayer) => stayer !== player);
        // As it is now: the page adds to its record until it is gone.
        this.ended.push(
            structuredClone(this.toEnded(player, { leftAtMs: this.clock.nowMs(), endedAtMs: this.clock.nowMs() }))
        );
        player.simulated.close(this.input.tabCloseMs);
    }

    private async joinRunningRoom(): Promise<void> {
        const opened = this.openPage();
        this.entering.add(opened);
        const player = await this.enter(opened).catch((error) => toError(error));
        this.entering.delete(opened);
        if (player instanceof Error) {
            this.failedJoins.push(player.message);
        }
        if (player instanceof Error || this.isSendingOver) {
            opened.simulated.close(0);
            return;
        }
        this.present.push(player);
        this.startSending(player);
    }

    private async join(): Promise<PresentPlayer> {
        const opened = this.openPage();
        return await this.clock.runUntilSettled(this.enter(opened), ENTER_TIMEOUT_MS).catch((error) => {
            opened.simulated.close(0);
            throw error;
        });
    }

    private openPage(): OpenedPage {
        this.opened += 1;
        const name = `p${this.opened}`;
        const simulated = openSimulatedPage({
            name,
            seed: this.input.seed * 1_000 + this.opened,
            clock: this.clock,
            network: this.network,
            peers: this.peers,
            server: this.server,
            programs: this.programs
        });
        return { name, simulated };
    }

    private async enter({ name, simulated }: OpenedPage): Promise<PresentPlayer> {
        const { arm, ackDelayMs, confirmationTtlMs, ackTimeoutMs, maxResends, repair, gapWaitMs } = this.input;
        const sessionId = await simulated.page.enter({
            arm,
            ackDelayMs,
            confirmationTtlMs,
            ackTimeoutMs,
            maxResends,
            repair,
            gapWaitMs,
            lossShare: 0,
            cacheForgetShare: 0,
            observesLinks: this.input.observesLinks || this.input.closedLink !== undefined,
            fullChannelRetryMs: this.input.fullChannelRetryMs,
            channelLimitBytes: this.input.channelLimitBytes,
            closesLinks: this.input.closedLink !== undefined,
            apiBaseUrl: SIMULATED_API_ORIGIN,
            pageName: name,
            roomId: ROOM_ID,
            createsRoom: name === 'p1'
        });
        const joinedAtMs = this.clock.nowMs();
        return { name, sessionId, simulated, joinedAtMs, measuredFromMs: joinedAtMs };
    }

    private startSending({ name, simulated }: PresentPlayer): void {
        const { sendIntervalMs, payloadBytes, messagesAtOnce, senders } = this.input;
        const delayMs = this.random() * sendIntervalMs;
        if (senders === 'every-page' || name === 'p1') {
            simulated.page.startSending({ delayMs, intervalMs: sendIntervalMs, payloadBytes, messagesAtOnce });
        }
    }

    private async runUntil(untilMs: number): Promise<void> {
        // In steps, so the memory is seen while the room runs.
        while (this.clock.nowMs() < untilMs) {
            await this.clock.runUntil(Math.min(untilMs, this.clock.nowMs() + 1_000));
            this.peakMemoryBytes = Math.max(this.peakMemoryBytes, process.memoryUsage.rss());
        }
    }

    private toEnded(
        { name, joinedAtMs, measuredFromMs, simulated }: PresentPlayer,
        { leftAtMs, endedAtMs }: { readonly leftAtMs: number | undefined; readonly endedAtMs: number; }
    ): EdgeTrialParticipant {
        return {
            ...simulated.page.readRecord(),
            name,
            joinedAtMs,
            leftAtMs,
            leftBy: leftAtMs === undefined ? undefined : 'closed-context',
            taskMs: 0,
            measuredMs: endedAtMs - measuredFromMs,
            consoleErrors: simulated.consoleErrors,
            contactedHosts: []
        };
    }
}

/** Keeps the server's many lines; what it calls an error is only shown. */
function createServerLog(lines: string[]): Console {
    const keep = (...values: SimulatedGlobal[]) => {
        lines.push(values.map(String).join(' '));
    };
    return Object.assign(Object.create(console) as Console, { log: keep, info: keep, debug: keep, warn: keep });
}
