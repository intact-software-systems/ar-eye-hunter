import assert from 'node:assert/strict';
import { readManagedApiApplicationName } from '../../managed-api/managed-api-database-sessions.mts';
import type {
    ManagedApiServerLifecycleControls,
    ManagedApiServerPlan
} from '../../managed-api/with-managed-api-server-plans.mts';
import {
    countUpReplicaLinks,
    type ManagedAdminRealtimeReader
} from '../replica-link/managed-admin-realtime-reader.mts';
import type { ProofDatabaseRelay } from './relays/proof-database-relay.mts';
import type { ProofLinkRelay } from './relays/proof-link-relay.mts';
import type { SessionOwnershipProofPostgres } from './session-ownership-proof-postgres.mts';
import { SESSION_OWNERSHIP_PROCESSES, type SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** How often a pause that caught an open transaction is made again: such transactions last milliseconds. */
const PAUSE_ATTEMPT_LIMIT = 20;
/** How long PostgreSQL has to take in what a process sent just before its pause, and a process to go on after one. */
const PAUSE_SETTLE_MS = 25;
/** How long the links of the process behind the relay have to come up: the others dial it at most 2 s apart. */
const LINKS_UP_TIMEOUT_MS = 10_000;

export namespace SessionOwnershipProcessFaults {
    /** What a process says of its links that are down, and of what it dropped there: once for each message and link. */
    export interface LinksDown {
        readonly listed: number;
        readonly signalsDropped: number;
        readonly fastDropped: number;
    }

    export interface Input {
        /** Names the logs of the processes the faults start. */
        readonly scenario: string;
        /** In process order: the first plan is A. */
        readonly plans: readonly ManagedApiServerPlan[];
        readonly controls: ManagedApiServerLifecycleControls;
        readonly databaseRelay: ProofDatabaseRelay;
        readonly linkRelay: ProofLinkRelay;
        readonly realtime: ManagedAdminRealtimeReader;
        readonly database: SessionOwnershipProofPostgres;
    }
}

/** The faults one scenario applies to the run's processes, and the way back to a whole cluster. */
export class SessionOwnershipProcessFaults {
    readonly #input: SessionOwnershipProcessFaults.Input;
    readonly #faulted = new Set<SessionOwnershipProofSocket.Process>();
    readonly #logPaths = new Map<SessionOwnershipProofSocket.Process, string>();

    constructor(input: SessionOwnershipProcessFaults.Input) {
        this.#input = input;
    }

    /** Pauses the process (SIGSTOP): it keeps its sockets and its database sessions and runs nothing. */
    async suspend(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        this.#faulted.add(apiProcess);
        await this.#input.controls.suspend(this.#toPlan(apiProcess).port);
    }

    /**
     * Pauses the processes while none of them is inside a database transaction. One paused inside keeps the rows it
     * wrote locked until PostgreSQL ends its session, and a process that still runs waits for them meanwhile. Answers
     * how many pauses it took.
     */
    async suspendOutsideTransactions(apiProcesses: readonly SessionOwnershipProofSocket.Process[]): Promise<number> {
        const applicationNames = apiProcesses.map((apiProcess) =>
            readManagedApiApplicationName(this.#toPlan(apiProcess).env.DATABASE_URL!)
        );
        for (let attempt = 1; attempt <= PAUSE_ATTEMPT_LIMIT; attempt += 1) {
            await Promise.all(apiProcesses.map((apiProcess) => this.suspend(apiProcess)));
            await pauseFor(PAUSE_SETTLE_MS);
            if (!await this.#input.database.hasOpenTransaction(applicationNames)) {
                return attempt;
            }
            await Promise.all(apiProcesses.map((apiProcess) => this.resume(apiProcess)));
            await pauseFor(PAUSE_SETTLE_MS);
        }
        assert.fail(
            `Each of ${PAUSE_ATTEMPT_LIMIT} pauses of ${apiProcesses.join(' and ')} caught an open transaction`
        );
    }

    async resume(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        await this.#input.controls.resume(this.#toPlan(apiProcess).port);
    }

    /** Kills the process: its sockets close without a close frame. */
    async crash(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        this.#faulted.add(apiProcess);
        await this.#input.controls.stop(this.#toPlan(apiProcess).port, 'crash');
    }

    /**
     * Asks the process to stop as a deployment does (SIGTERM) and answers at once: what the other processes do while
     * it stops is what a planned restart shows. The answered promise resolves once it exited in order.
     */
    stopInOrder(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        this.#faulted.add(apiProcess);
        return this.#input.controls.stop(this.#toPlan(apiProcess).port, 'graceful');
    }

    /** Starts a stopped process again as it was planned, under a log of its own; resolves once it is ready. */
    async restart(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        await this.#start(apiProcess, this.#toPlan(apiProcess).env);
    }

    /**
     * Restarts the process behind the proof's relays, its database connections and its replica links, where it stays until
     * the faults are restored. Its sockets close with it, so a scenario does this before it connects anything. Answers
     * when the process was ready.
     */
    async routeThroughDatabaseRelay(apiProcess: SessionOwnershipProofSocket.Process): Promise<number> {
        const plan = this.#toPlan(apiProcess);
        this.#faulted.add(apiProcess);
        await this.#input.controls.stop(plan.port, 'graceful');
        const relayedUrl = this.#input.databaseRelay.toRelayedUrl(plan.env.DATABASE_URL!);
        const linkAddress = this.#input.linkRelay.toRelayedAddress(plan.env.RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS!);
        await this.#start(apiProcess, {
            ...plan.env,
            DATABASE_URL: relayedUrl,
            RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: linkAddress
        });
        const readyAtEpochMs = Date.now();
        await this.#waitForRelayedLinks();
        return readyAtEpochMs;
    }

    /** Partitions every process behind the relay from the database until the faults are restored. */
    cutDatabaseRelay(): number {
        this.#input.databaseRelay.cut();
        return Date.now();
    }

    /** The database answers the process behind the relay nothing more, and refuses it nothing, until it is restored. */
    silenceDatabase(): void {
        this.#input.databaseRelay.silence();
    }

    /**
     * Loses every notice to the process behind the relay, whichever way it goes; its queries and its lease renewals go
     * on. What goes over a replica link is encrypted, so the notices on it are lost with the link itself.
     */
    loseNotices(): void {
        this.loseNotifies();
        this.#input.linkRelay.cut();
    }

    /** Loses every NOTIFY to the process behind the relay. Its replica links go on and carry the notices. */
    loseNotifies(): void {
        this.#input.databaseRelay.loseNotices();
    }

    /** The database refuses the process behind the relay each NOTIFY of a claim or a release, and takes everything else. */
    refuseNotifies(): void {
        this.#input.databaseRelay.refuseSessionRouteNotices();
    }

    takeNotifies(): void {
        this.#input.databaseRelay.takeSessionRouteNotices();
    }

    /** How many NOTIFYs of the session's claim or release were refused. */
    countRefusedNotifies(sessionId: string): number {
        return this.#input.databaseRelay.getRefusedSessionRouteNotices()
            .filter((notice) => notice.includes(sessionId)).length;
    }

    /** Ends every link of the process behind the relay and lets none come up until they are restored. */
    cutLinks(): void {
        this.#input.linkRelay.cut();
    }

    /** Holds every NOTIFY to the process behind the relay back until they are restored, and breaks its links until then. */
    holdNotices(): void {
        this.#input.databaseRelay.holdNotices();
        this.#input.linkRelay.cut();
    }

    /** What was held back arrives now; what was lost stays lost. */
    async restoreNotices(): Promise<void> {
        this.#input.databaseRelay.restoreNotices();
        await this.restoreLinks();
    }

    /** Lets the links of the process behind the relay come up again; resolves once every running process has its own. */
    async restoreLinks(): Promise<void> {
        this.#input.linkRelay.restore();
        await this.#waitForRelayedLinks();
    }

    /**
     * Gives back a whole cluster: each process a fault touched is started afresh as it was planned. One that lost
     * its lease while paused or partitioned has stopped itself, and the lifecycle controls still report it running.
     */
    async restore(): Promise<void> {
        this.#input.databaseRelay.restore();
        this.#input.linkRelay.restore();
        for (const apiProcess of this.#faulted) {
            const { port } = this.#toPlan(apiProcess);
            if (this.#input.controls.getState(port) === 'suspended') {
                await this.resume(apiProcess);
            }
            if (this.#input.controls.getState(port) !== 'stopped') {
                await this.#input.controls.stop(port, 'crash');
            }
            await this.restart(apiProcess);
        }
    }

    async readLinksDown(
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<SessionOwnershipProcessFaults.LinksDown> {
        const { replicaLinks, rtcSignals, fastMessages } = await this.#input.realtime.read(this.#toPlan(apiProcess));
        return {
            listed: replicaLinks.links.filter(({ status }) => status === 'down').length,
            signalsDropped: rtcSignals.counts.dropped['link-down'],
            fastDropped: fastMessages.counts.dropped['link-down']
        };
    }

    /** The log the process writes now: its own since a fault of this scenario started it, else the run's. */
    getLogPath(apiProcess: SessionOwnershipProofSocket.Process): string {
        return this.#logPaths.get(apiProcess) ?? this.#toPlan(apiProcess).logPath;
    }

    async #waitForRelayedLinks(): Promise<void> {
        const running = this.#input.plans.filter(({ port }) => this.#input.controls.getState(port) === 'running');
        await this.#input.realtime.waitUntil(
            running,
            ({ replicaLinks }) => countUpReplicaLinks(replicaLinks) === running.length - 1,
            LINKS_UP_TIMEOUT_MS
        );
        // A process can still dial the one that ran behind the relay before, until it reads its peers again.
        await waitForOutcome(() => this.#input.linkRelay.countLinks() === running.length - 1, LINKS_UP_TIMEOUT_MS);
        assert.equal(
            this.#input.linkRelay.countLinks(),
            running.length - 1,
            'The links run through the proof\'s relay'
        );
    }

    async #start(apiProcess: SessionOwnershipProofSocket.Process, env: Record<string, string>): Promise<void> {
        const plan = this.#toPlan(apiProcess);
        const logPath = `${plan.logPath}.${this.#input.scenario}-${crypto.randomUUID().slice(0, 8)}`;
        this.#logPaths.set(apiProcess, logPath);
        await this.#input.controls.restart(plan.port, { ...plan, env, logPath });
    }

    #toPlan(apiProcess: SessionOwnershipProofSocket.Process): ManagedApiServerPlan {
        return this.#input.plans[SESSION_OWNERSHIP_PROCESSES.indexOf(apiProcess)]!;
    }
}
