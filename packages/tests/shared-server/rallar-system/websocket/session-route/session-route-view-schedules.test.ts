import { expect, it } from 'vitest';

import { WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import type { WsSessionHolderRecord } from '@shared-server/rallar-system/client-state/connection-holder/ws-session-holder-reader.ts';
import type { SessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import {
    SESSION_ROUTE_RETENTION_MS,
    SessionRouteView
} from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

const SESSION = 'session-1';
const PROCESS_COUNT = 3;
const SCHEDULES = 3_000;
const STEPS_PER_SCHEDULE = 80;
/** Shorter than the retention, so that a lease can lapse while a connect is still young enough to register. */
const LEASE_MS = 40_000;
const HEARTBEAT_MS = 10_000;
/** Republish rounds without loss after a schedule, one heartbeat apart: enough for every ended process to lapse. */
const SETTLING_ROUNDS = 8;

/** An API process. A paused one runs nothing and keeps its sockets; a gone one has none left. */
interface Process {
    readonly holderId: string;
    readonly view: SessionRouteView;
    renewedAtMs: number;
    state: 'running' | 'paused' | 'gone';
}

/** A committed connect. Its record stands until its own disconnect commits, as in the database. */
interface Generation {
    readonly process: Process;
    readonly scope: number;
    readonly generationId: string;
    readonly generationVersion: number;
    readonly startedAtMs: number;
    predecessors: readonly WsSessionHolderRecord[];
    /** The connects committed when it read its predecessors: a later one, older in version, is of the other scope. */
    committedAtRead: readonly Generation[];
    state: 'committed' | 'read' | 'open' | 'closed' | 'refused';
    recorded: boolean;
}

interface InFlightNotice {
    readonly to: Process;
    readonly notice: SessionRouteNotice;
}

/** What a process read from the database, applied only later: whatever happened since is not in it. */
type AppliedRead = () => void;

/**
 * Three API processes that pause, resume, crash and are fenced, one session id used in two scopes, the database's
 * records and leases, and a network that loses, repeats and reorders.
 */
class HandoverModel {
    nowMs = 0;
    startedProcesses = 0;
    lapsedWhilePaused = 0;
    readonly seed: number;
    readonly random: () => number;
    readonly processes: Process[] = [];
    readonly generations: Generation[] = [];
    inFlight: InFlightNotice[] = [];
    pendingReads: AppliedRead[] = [];
    /** In every third schedule a connect waits long between its read and its socket, as beside a busy process. */
    readonly registerShare: number;
    /** Each move with its share of the steps; the last takes what the others leave of one. */
    readonly getMoves = (): readonly (readonly [share: number, move: () => void])[] => [
        [0.13, () => this.commitConnect()],
        [0.10, () => this.rememberCommittedAndReadPredecessors(this.pickRunning('committed'))],
        [this.registerShare, () => this.register(this.pickRunning('read'))],
        [0.17, () => this.deliver(this.takeInFlight())],
        [0.08, () => this.takeInFlight()],
        [0.06, () => this.deliver(this.pick(this.inFlight))],
        [0.05, () => this.close(this.pickRunning('open'))],
        [0.05, () => this.disconnect()],
        [0.04, () => this.republish()],
        [0.05, () => this.advanceClock(this.pickClockStepMs())],
        [0.03, () => this.pause()],
        [0.03, () => this.resume()],
        [0.02, () => this.fence()],
        [0.005, () => this.crash()],
        [0.015, () => this.pollLeases()],
        [0.01, () => this.readDeletedRecords(this.pick(this.getProcesses('running')))],
        [0.01, () => this.readNewerConnection(this.pick(this.getProcesses('running')))],
        [0.15, () => this.pendingReads.shift()?.()]
    ];

    constructor(seed: number) {
        this.seed = seed;
        this.registerShare = seed % 3 === 0 ? 0.01 : 0.10;
        this.random = createSeededRandom(seed);
        for (let count = 0; count < PROCESS_COUNT; count += 1) {
            this.startProcess();
        }
    }

    startProcess(): void {
        const holderId = `p${this.startedProcesses += 1}`;
        const process: Process = {
            holderId,
            view: new SessionRouteView({
                holderId,
                nowMs: () => this.nowMs,
                isOwnLeaseValid: () => this.isLeaseValid(process)
            }),
            renewedAtMs: this.nowMs,
            state: 'running'
        };
        this.processes.push(process);
    }

    /** By the process's own clock, from the send of its last renewal. */
    isLeaseValid(process: Process): boolean {
        return this.nowMs < process.renewedAtMs + LEASE_MS;
    }

    /** As the database's lease read answers it to another process. */
    isLapsed(process: Process): boolean {
        return this.nowMs >= process.renewedAtMs + LEASE_MS + WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS;
    }

    pick<T>(values: readonly T[]): T | undefined {
        return values[Math.floor(this.random() * values.length)];
    }

    pickRunning(state: Generation['state']): Generation | undefined {
        return this.pick(this.generations.filter((found) => found.state === state && found.process.state === 'running'));
    }

    getProcesses(state: Process['state']): readonly Process[] {
        return this.processes.filter((process) => process.state === state);
    }

    getNewest(generations: readonly Generation[] = this.generations): Generation | undefined {
        return generations.toSorted((left, right) => right.generationVersion - left.generationVersion)[0];
    }

    publish(notice: SessionRouteNotice | undefined): void {
        if (notice) {
            this.inFlight.push(...this.processes.filter(({ state }) => state !== 'gone').map((to) => ({ to, notice })));
        }
    }

    /**
     * The version is the ticket's, so a connect can commit after a newer one; where that one is of the same scope the
     * connect is answered `inactive`, with no record, as it is for a process whose lease is not live.
     */
    commitConnect(): void {
        const process = this.pick(this.getProcesses('running'));
        const scope = this.random() < 0.3 ? 1 : 0;
        const offset = 1 + Math.floor(this.random() * 3);
        const newestVersion = this.getNewest()?.generationVersion ?? 0;
        const generationVersion = this.random() < 0.3 ? newestVersion - offset : newestVersion + offset;
        const inScope = this.getNewest(this.generations.filter((committed) => committed.scope === scope));
        const isKnown = this.generations.some((committed) => committed.generationVersion === generationVersion);
        if (!process || !this.isLeaseValid(process) || isKnown || generationVersion <= (inScope?.generationVersion ?? 0)) {
            return;
        }
        this.generations.push({
            process,
            scope,
            generationId: `g${generationVersion}`,
            generationVersion,
            startedAtMs: this.nowMs,
            predecessors: [],
            committedAtRead: [],
            state: 'committed',
            recorded: true
        });
    }

    rememberCommittedAndReadPredecessors(generation: Generation | undefined): void {
        if (generation) {
            generation.process.view.rememberCommitted(SESSION, generation.generationVersion);
            generation.predecessors = this.generations.filter(({ recorded }) => recorded)
                .map(({ process, generationId }) => ({ holderId: process.holderId, recordKey: generationId }));
            generation.committedAtRead = [...this.generations];
            generation.state = 'read';
        }
    }

    register(generation: Generation | undefined): void {
        if (!generation) {
            return;
        }
        const { process } = generation;
        const registered = process.view.registerConnect({ sessionId: SESSION, ...generation });
        if (registered.status !== 'registered') {
            this.assertRefusable(generation);
            generation.state = 'refused';
            return;
        }
        expect(this.isLeaseValid(process), `${generation.generationId} opens without a lease`).toBe(true);
        this.closeReplaced(process, generation.generationVersion);
        if (this.random() < 0.1) {
            this.close(generation);
            return;
        }
        generation.state = 'open';
        this.publish(registered.claim);
    }

    /** What the socket server does: it knows its open sockets, whatever the view has forgotten. */
    closeReplaced(process: Process, generationVersion: number): void {
        this.generations
            .filter((older) => older.process === process && older.state === 'open' && older.generationVersion < generationVersion)
            .forEach((older) => this.close(older));
    }

    close(generation: Generation | undefined): void {
        if (generation) {
            generation.state = 'closed';
            generation.process.view.closeGeneration(SESSION, generation.generationId);
        }
    }

    /** By its own process after the close, or by a survivor once that process's lease lapsed, whatever it still runs. */
    disconnect(): void {
        const ended = this.pick(this.generations.filter((generation) => this.isDisconnectable(generation)));
        if (ended) {
            ended.recorded = false;
        }
    }

    isDisconnectable({ recorded, state, process }: Generation): boolean {
        return recorded && (state === 'closed' || state === 'refused' || this.isLapsed(process));
    }

    /** A notice to a paused process waits for it; one to a process that is gone is lost. */
    deliver(sent: InFlightNotice | undefined): void {
        if (sent?.to.state === 'paused') {
            this.inFlight.push(sent);
        }
        if (sent?.to.state !== 'running') {
            return;
        }
        const { view } = sent.to;
        if (sent.notice.kind === 'session-route-release') {
            view.applyRelease(sent.notice);
            return;
        }
        this.closeReplaced(sent.to, sent.notice.generationVersion);
        this.publish(view.applyClaim(sent.notice));
    }

    takeInFlight(): InFlightNotice | undefined {
        return this.inFlight.splice(Math.floor(this.random() * this.inFlight.length), 1)[0];
    }

    republish(): void {
        for (const { view } of this.getProcesses('running')) {
            view.getUnansweredClaims().forEach((claim) => this.publish(claim));
        }
    }

    /** Short, or long enough for a version to be forgotten, or just past the lapse of a paused process. */
    pickClockStepMs(): number {
        const paused = this.pick(this.getProcesses('paused'));
        if (paused && this.random() < 0.4) {
            return Math.max(0, paused.renewedAtMs + LEASE_MS + WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS - this.nowMs);
        }
        return Math.floor(this.random() * (this.random() < 0.5 ? 5_000 : 90_000));
    }

    advanceClock(byMs: number): void {
        const renewing = this.getProcesses('running').filter((process) => this.isLeaseValid(process));
        this.nowMs += byMs;
        for (const process of renewing) {
            process.renewedAtMs += Math.floor((this.nowMs - process.renewedAtMs) / HEARTBEAT_MS) * HEARTBEAT_MS;
        }
    }

    pause(): void {
        const process = this.pick(this.getProcesses('running'));
        if (process) {
            process.state = 'paused';
        }
    }

    /** What the process was doing goes on before it finds its lease lapsed. */
    resume(process: Process | undefined = this.pick(this.getProcesses('paused'))): void {
        if (process) {
            process.state = 'running';
            this.lapsedWhilePaused += this.isLapsed(process) ? 1 : 0;
        }
    }

    fence(): void {
        this.end(this.pick(this.getProcesses('running').filter((process) => !this.isLeaseValid(process))));
    }

    crash(): void {
        this.end(this.pick(this.getProcesses('running')));
    }

    /** The process ends with its sockets, its records stay, and another process takes its place. */
    end(process: Process | undefined): void {
        if (!process) {
            return;
        }
        process.state = 'gone';
        this.inFlight = this.inFlight.filter(({ to }) => to !== process);
        this.generations.filter((generation) => generation.process === process).forEach((generation) => {
            generation.state = 'closed';
        });
        this.startProcess();
    }

    pollLeases(): void {
        for (const { view } of this.getProcesses('running')) {
            this.processes.filter((process) => this.isLapsed(process))
                .forEach(({ holderId }) => view.removeLapsedHolder(holderId));
        }
    }

    readDeletedRecords(process: Process | undefined): void {
        const deleted = this.generations.filter(({ recorded }) => !recorded).map(({ generationId }) => generationId);
        const awaited = process?.view.getAwaitedRecordKeys().filter((recordKey) => deleted.includes(recordKey)) ?? [];
        this.pendingReads.push(() => process?.view.removeDeletedRecords(awaited));
    }

    /** The session's rows name each scope's newest connect; the newer of the two closes what is older here. */
    readNewerConnection(process: Process | undefined): void {
        const generationVersion = this.getNewest()?.generationVersion;
        this.pendingReads.push(() => {
            if (process?.state === 'running' && generationVersion !== undefined) {
                this.closeReplaced(process, generationVersion);
                process.view.replaceOlder(SESSION, generationVersion);
            }
        });
    }

    step(): void {
        let draw = this.random();
        for (const [share, move] of this.getMoves()) {
            draw -= share;
            if (draw < 0) {
                move();
                return;
            }
        }
    }

    /** Every process runs again and every connect and disconnect that is under way commits. */
    settle(notices: 'delivered' | 'lost'): void {
        this.getProcesses('paused').forEach((process) => this.resume(process));
        this.getProcesses('running').filter((process) => !this.isLeaseValid(process)).forEach((process) => this.end(process));
        this.generations.filter(({ state }) => state === 'committed').forEach((generation) => this.rememberCommittedAndReadPredecessors(generation));
        this.generations.filter(({ state }) => state === 'read').forEach((generation) => this.register(generation));
        for (let round = 0; round < SETTLING_ROUNDS; round += 1) {
            this.advanceClock(HEARTBEAT_MS);
            this.runDatabaseReads();
            this.republish();
            if (notices === 'lost') {
                this.inFlight = [];
            }
            while (this.inFlight.length > 0) {
                this.deliver(this.takeInFlight());
                this.assertOneHere();
            }
        }
    }

    runDatabaseReads(): void {
        this.pollLeases();
        this.getProcesses('running').forEach((process) => this.readNewerConnection(process));
        this.runPendingReads();
        this.generations.filter((generation) => this.isDisconnectable(generation)).forEach((generation) => {
            generation.recorded = false;
        });
        this.getProcesses('running').forEach((process) => this.readDeletedRecords(process));
        this.runPendingReads();
        this.assertOneHere();
    }

    runPendingReads(): void {
        this.pendingReads.splice(0).forEach((apply) => apply());
    }

    getUnansweredClaims(): readonly SessionRouteNotice[] {
        return this.getProcesses('running').flatMap(({ view }) => view.getUnansweredClaims());
    }

    getHere(): readonly Generation[] {
        return this.generations.filter(({ process, generationId }) => process.state !== 'gone' && process.view.resolveRoute(SESSION, generationId) === 'here');
    }

    /** The connects this one knew of whose socket is still open where the process may still use it. */
    getOlderOpen(generation: Generation): readonly Generation[] {
        return generation.committedAtRead.filter((older) =>
            older.state === 'open' && older.generationVersion < generation.generationVersion && !this.isLapsed(older.process)
        );
    }

    /** Runs after every step, hundreds of thousands of times, so it builds an `expect` for a broken model alone. */
    assertOneHere(): void {
        const here = this.getHere();
        const olderOpen = here.flatMap((generation) => this.getOlderOpen(generation));
        if (here.length > 1 || olderOpen.length > 0) {
            const toIds = (generations: readonly Generation[]) => generations.map(({ generationId }) => generationId);
            expect({ seed: this.seed, here: toIds(here), olderOpen: toIds(olderOpen) })
                .toEqual({ seed: this.seed, here: toIds(here).slice(0, 1), olderOpen: [] });
        }
    }

    /** The newest connect is refused for its age or its process's lapsed lease alone. */
    assertRefusable(refused: Generation): void {
        const isTooOld = this.nowMs - refused.startedAtMs >= SESSION_ROUTE_RETENTION_MS;
        const mayBeRefused = refused !== this.getNewest() || isTooOld || !this.isLeaseValid(refused.process);
        expect(mayBeRefused, `${refused.generationId} is the newest and refused`).toBe(true);
    }
}

it('serves one generation at a time and settles on the newest, whatever the network and the processes do', () => {
    const settled = { onNewest: 0, afterNewestClosed: 0, lapsedWhilePaused: 0 };
    for (let seed = 0; seed < SCHEDULES; seed += 1) {
        const model = new HandoverModel(seed);
        for (let step = 0; step < STEPS_PER_SCHEDULE; step += 1) {
            model.step();
            model.assertOneHere();
        }
        model.settle(seed % 2 === 0 ? 'delivered' : 'lost');
        expect({ seed, unanswered: model.getUnansweredClaims() }).toEqual({ seed, unanswered: [] });
        settled.lapsedWhilePaused += model.lapsedWhilePaused;
        const newest = model.getNewest();
        if (!newest || newest.process.state === 'gone' || newest.state === 'refused') {
            continue;
        }
        const olderOpen = model.getOlderOpen(newest).map(({ generationId }) => generationId);
        expect({ seed, olderOpen }).toEqual({ seed, olderOpen: [] });
        if (newest.state === 'open') {
            const here = model.getHere().map(({ generationId }) => generationId);
            expect({ seed, here }).toEqual({ seed, here: [newest.generationId] });
            settled.onNewest += 1;
        }
        else {
            settled.afterNewestClosed += 1;
        }
    }
    expect(settled.onNewest).toBeGreaterThan(SCHEDULES / 4);
    expect(settled.afterNewestClosed).toBeGreaterThan(SCHEDULES / 20);
    expect(settled.lapsedWhilePaused).toBeGreaterThan(SCHEDULES / 20);
});
