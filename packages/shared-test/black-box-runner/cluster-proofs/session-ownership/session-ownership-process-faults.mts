import assert from 'node:assert/strict';
import { readManagedApiApplicationName } from '../../managed-api/managed-api-database-sessions.mts';
import type {
    ManagedApiServerLifecycleControls,
    ManagedApiServerPlan
} from '../../managed-api/with-managed-api-server-plans.mts';
import type { ProofDatabaseRelay } from './proof-database-relay.mts';
import type { SessionOwnershipProofPostgres } from './session-ownership-proof-postgres.mts';
import { SESSION_OWNERSHIP_PROCESSES, type SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { pauseFor } from './wait-for-outcome.mts';

/** How often a pause that caught an open transaction is made again: such transactions last milliseconds. */
const PAUSE_ATTEMPT_LIMIT = 20;
/** How long PostgreSQL has to take in what a process sent just before its pause, and a process to go on after one. */
const PAUSE_SETTLE_MS = 25;

export namespace SessionOwnershipProcessFaults {
    export interface Input {
        /** Names the logs of the processes the faults start. */
        readonly scenario: string;
        /** In process order: the first plan is A. */
        readonly plans: readonly ManagedApiServerPlan[];
        readonly controls: ManagedApiServerLifecycleControls;
        readonly databaseRelay: ProofDatabaseRelay;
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
     * Restarts the process behind the proof's database relay, where it stays until the faults are restored. Its
     * sockets close with it, so a scenario does this before it connects anything. Answers when the process was ready.
     */
    async routeThroughDatabaseRelay(apiProcess: SessionOwnershipProofSocket.Process): Promise<number> {
        const plan = this.#toPlan(apiProcess);
        this.#faulted.add(apiProcess);
        await this.#input.controls.stop(plan.port, 'graceful');
        const relayedUrl = this.#input.databaseRelay.toRelayedUrl(plan.env.DATABASE_URL!);
        await this.#start(apiProcess, { ...plan.env, DATABASE_URL: relayedUrl });
        return Date.now();
    }

    /** Partitions every process behind the relay from the database until the faults are restored. */
    cutDatabaseRelay(): number {
        this.#input.databaseRelay.cut();
        return Date.now();
    }

    /** Loses every notice to the processes behind the relay; their queries and their lease renewals go on. */
    loseNotices(): void {
        this.#input.databaseRelay.loseNotices();
    }

    /** Holds every notice to the processes behind the relay back until they are restored. */
    holdNotices(): void {
        this.#input.databaseRelay.holdNotices();
    }

    restoreNotices(): void {
        this.#input.databaseRelay.restoreNotices();
    }

    /**
     * Gives back a whole cluster: each process a fault touched is started afresh as it was planned. One that lost
     * its lease while paused or partitioned has stopped itself, and the lifecycle controls still report it running.
     */
    async restore(): Promise<void> {
        this.#input.databaseRelay.restore();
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

    /** The log the process writes now: its own since a fault of this scenario started it, else the run's. */
    getLogPath(apiProcess: SessionOwnershipProofSocket.Process): string {
        return this.#logPaths.get(apiProcess) ?? this.#toPlan(apiProcess).logPath;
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
