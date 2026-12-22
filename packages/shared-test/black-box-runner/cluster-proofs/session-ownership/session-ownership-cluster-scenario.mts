import { parseAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    computeSessionOwnershipViolations,
    type SessionOwnershipLateCloseReading
} from './compute-session-ownership-violations.mts';
import { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';

const SIGNALS_PER_BATCH = 5;
/** How long a settled batch has to arrive whole on the session's current socket before the counts are read. */
const SIGNAL_DELIVERY_TIMEOUT_MS = 5_000;
/** How long every socket is watched after a batch for a repeated or misdirected signal. */
const QUIET_WINDOW_MS = 1_000;
/**
 * How long the server has to complete a handover: to close each socket the session left and settle on one owner.
 * The live-delivery plan leaves the reconnect bound to a maintainer ruling; this value only separates "closed on
 * handover" from "never closed".
 */
const HANDOVER_BOUND_MS = 5_000;
/** How many settled batches a simultaneous reconnect may take before one arrives whole on the surviving socket. */
const RECOVERY_BATCH_LIMIT = 3;
/** How long the proof's own late close of a socket has to reach the proof as a close event. */
const LATE_CLOSE_EVENT_TIMEOUT_MS = 5_000;
/**
 * How long the server has to run the disconnect of the socket the proof closed late. A fixed pause: a disconnect
 * that rightly retires nothing changes no snapshot and sends no frame, so nothing black-box shows that it ran.
 */
const LATE_CLOSE_SETTLE_MS = 2_000;

const PROCESSES = ['A', 'B', 'C'] as const;

const PROPERTIES = {
    'stale-socket': 'within the bound the server closes the socket on A the session left for B; signals arrive at ' +
        'most once, never on A after the handover, and a batch sent after it arrives whole on B',
    'simultaneous-reconnect': 'within the bound one of the sockets on B and C stays open and the server closes the ' +
        'other and the socket on A; signals arrive at most once, never on a socket the session left, and a batch ' +
        'arrives whole on the surviving socket',
    'delayed-close': 'the late close of the socket on A leaves the session connected under the generation of its ' +
        'socket on B, which stays open and takes a batch whole, each signal once'
} as const;

export namespace SessionOwnershipClusterScenario {
    export interface Input {
        readonly plans: readonly ManagedApiServerPlan[];
        readonly artifactDir: string;
    }

    export type ScenarioName = keyof typeof PROPERTIES;

    export interface Result {
        readonly scenario: ScenarioName;
        readonly property: string;
        /** When the session's later connect, or the last of its simultaneous ones, had settled; `null` before it. */
        readonly handoverAtEpochMs: number | null;
        readonly sockets: readonly SessionOwnershipProofSocket.State[];
        readonly batches: readonly SessionOwnershipSignalBatch.Observation[];
        /** The delayed close's durable evidence; `null` for a scenario that closes no socket itself. */
        readonly lateClose: SessionOwnershipLateCloseReading | null;
        /** Why the scenario could not be carried out, which judges nothing; `null` when it ran to its end. */
        readonly setupFailure: string | null;
        /** Each way the observations depart from the property; none when it holds or the setup failed. */
        readonly violations: readonly string[];
    }

    /** What one scenario gathers while it runs; it stays readable when the scenario throws part-way. */
    export interface Trial {
        readonly scenario: ScenarioName;
        /** A workspace of the trial's own, so no scenario meets the sockets of another. */
        readonly scope: StateScope;
        readonly sockets: SessionOwnershipProofSocket[];
        readonly batches: SessionOwnershipSignalBatch.Observation[];
        handoverAtEpochMs: number | null;
        lateClose: SessionOwnershipLateCloseReading | null;
    }

    /** One scenario's two sessions: the recipient's first socket and the sender's only socket are both on A. */
    export interface Parties {
        readonly recipient: ProofSession;
        readonly predecessor: SessionOwnershipProofSocket;
        readonly senderSession: ProofSession;
        readonly sender: SessionOwnershipProofSocket;
    }

    /** One batch: who may take it, and what ends the wait for it before the quiet window. */
    export interface BatchPlan {
        readonly phase: SessionOwnershipSignalBatch.Phase;
        readonly recipientSockets: readonly SessionOwnershipProofSocket[];
        readonly isSettled: (batch: SessionOwnershipSignalBatch) => boolean;
        readonly timeoutMs: number;
    }
}

/**
 * States what a session's single connection owner must provide across three API processes: the server closes a
 * socket the session left, a signal never arrives twice, and after the handover the session's one current socket
 * takes each signal once. A signal sent while the handover is under way may be dropped: its route is uncertain.
 * Every scenario is carried out and recorded, a thrown setup failure included; the run fails afterwards, naming
 * each property that did not hold and each scenario that could not be carried out.
 *
 * Reordered ownership notices are not stated here. No process tells another that a session moved, and the managed
 * faults stop, suspend or cut the database sessions of a whole process: none holds one notice back behind a later one.
 */
export class SessionOwnershipClusterScenario {
    readonly #input: SessionOwnershipClusterScenario.Input;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    readonly #trials: SessionOwnershipClusterScenario.Trial[] = [];

    constructor(input: SessionOwnershipClusterScenario.Input) {
        this.#input = input;
    }

    async run(): Promise<void> {
        const results = [
            await this.#judge('stale-socket', (trial) => this.#proveStaleSocket(trial)),
            await this.#judge('simultaneous-reconnect', (trial) => this.#proveSimultaneousReconnect(trial)),
            await this.#judge('delayed-close', (trial) => this.#proveDelayedClose(trial))
        ];
        for (const socket of this.#trials.flatMap((trial) => trial.sockets)) {
            socket.close();
        }
        await this.#writeEvidence(results);
        for (const result of results) {
            console.log(`${toVerdict(result)}: ${result.scenario}: ${result.property}`);
        }
        const failures = results.filter((result) => toVerdict(result) !== 'PASS');
        if (failures.length > 0) {
            throw new Error(toFailureReport(failures, results.length));
        }
    }

    /** Carries one scenario out; whatever it throws becomes its recorded setup failure, so the next still runs. */
    async #judge(
        scenario: SessionOwnershipClusterScenario.ScenarioName,
        prove: (trial: SessionOwnershipClusterScenario.Trial) => Promise<readonly string[]>
    ): Promise<SessionOwnershipClusterScenario.Result> {
        const trial: SessionOwnershipClusterScenario.Trial = {
            scenario,
            scope: { applicationId: 'session-ownership-proof', workspaceId: crypto.randomUUID() },
            sockets: [],
            batches: [],
            handoverAtEpochMs: null,
            lateClose: null
        };
        this.#trials.push(trial);
        let violations: readonly string[] = [];
        let setupFailure: string | null = null;
        try {
            violations = await prove(trial);
        }
        catch (error) {
            setupFailure = toError(error).message;
        }
        return {
            scenario,
            property: PROPERTIES[scenario],
            handoverAtEpochMs: trial.handoverAtEpochMs,
            sockets: trial.sockets.map((socket) => socket.toState()),
            batches: trial.batches,
            lateClose: trial.lateClose,
            setupFailure,
            violations
        };
    }

    /**
     * (a) The recipient connects on B while its socket on A stays open. The handover batch leaves at once and is
     * held only to at-most-once; settled batches leave once the server closed the socket on A, or, as today, once
     * the bound passed without that close, so what the socket on A then still takes is on record.
     */
    async #proveStaleSocket(trial: SessionOwnershipClusterScenario.Trial): Promise<readonly string[]> {
        const parties = await this.#connectParties(trial);
        const successor = await this.#openSocket(trial, parties.recipient, 'B');
        const handoverAtEpochMs = Date.now();
        trial.handoverAtEpochMs = handoverAtEpochMs;
        await this.#sendBatch(trial, parties, {
            phase: 'handover',
            recipientSockets: [parties.predecessor, successor],
            isSettled: () => parties.predecessor.closedByServer,
            timeoutMs: HANDOVER_BOUND_MS
        });
        const successors = [successor.toState()];
        const recovered = await this.#sendUntilWhole(trial, parties, {
            survivors: [successor],
            retired: [parties.predecessor]
        });
        return computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: HANDOVER_BOUND_MS,
            retired: [parties.predecessor.toState()],
            successors,
            batches: trial.batches,
            recovered,
            lateClose: null
        });
    }

    /**
     * (b) The recipient on A connects on B and C at the same time; the server may refuse or close the loser at
     * once. After the bound, settled batches are sent until one arrives whole on a socket that stayed open.
     */
    async #proveSimultaneousReconnect(trial: SessionOwnershipClusterScenario.Trial): Promise<readonly string[]> {
        const parties = await this.#connectParties(trial);
        const candidates = await this.#openSimultaneously(trial, parties.recipient, ['B', 'C']);
        const handoverAtEpochMs = Date.now();
        trial.handoverAtEpochMs = handoverAtEpochMs;
        await waitForOutcome(
            () => parties.predecessor.closedByServer && candidates.filter((socket) => socket.open).length === 1,
            HANDOVER_BOUND_MS
        );
        const successors = candidates.map((socket) => socket.toState());
        const recovered = await this.#sendUntilWhole(trial, parties, {
            survivors: candidates.filter((socket) => socket.open),
            retired: [parties.predecessor, ...candidates.filter((socket) => !socket.open)]
        });
        return computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: HANDOVER_BOUND_MS,
            retired: [parties.predecessor.toState()],
            successors,
            batches: trial.batches,
            recovered,
            lateClose: null
        });
    }

    /**
     * (c) The recipient connects on B, and only then closes its socket on A. Once the route view closes the
     * socket on A at the handover, the proof's close finds it closed and this scenario no longer exercises a late
     * close: it then needs a server-side disconnect of A that is withheld until B owns the session.
     */
    async #proveDelayedClose(trial: SessionOwnershipClusterScenario.Trial): Promise<readonly string[]> {
        const parties = await this.#connectParties(trial);
        const activeGenerationOnPredecessor = await this.#readActiveGeneration(trial, parties);
        const successor = await this.#openSocket(trial, parties.recipient, 'B');
        const handoverAtEpochMs = Date.now();
        trial.handoverAtEpochMs = handoverAtEpochMs;
        const activeGenerationBeforeClose = await this.#readSuccessorGeneration(
            trial,
            parties,
            activeGenerationOnPredecessor
        );
        parties.predecessor.close('session-ownership-late-close');
        const closed = await waitForOutcome(() => parties.predecessor.closes.length > 0, LATE_CLOSE_EVENT_TIMEOUT_MS);
        assert.ok(closed, 'The late close of the socket on A reaches the proof');
        await pauseFor(LATE_CLOSE_SETTLE_MS);
        const lateClose = {
            activeGenerationOnPredecessor,
            activeGenerationBeforeClose,
            activeGenerationAfterClose: await this.#readActiveGeneration(trial, parties)
        };
        trial.lateClose = lateClose;
        const recovered = await this.#sendUntilWhole(trial, parties, {
            survivors: [successor],
            retired: [parties.predecessor]
        });
        return computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: HANDOVER_BOUND_MS,
            retired: [],
            successors: [successor.toState()],
            batches: trial.batches,
            recovered,
            lateClose
        });
    }

    /**
     * The generation the client snapshot names once it names the socket on B: the first reading that differs from
     * the one taken on A alone. A snapshot that never does within the bound judges nothing about a late close, since
     * the disconnect of A would then rightly retire the generation it still names; that is a setup failure.
     */
    async #readSuccessorGeneration(
        trial: SessionOwnershipClusterScenario.Trial,
        parties: SessionOwnershipClusterScenario.Parties,
        activeGenerationOnPredecessor: string | null
    ): Promise<string> {
        const deadline = Date.now() + HANDOVER_BOUND_MS;
        while (true) {
            const generation = await this.#readActiveGeneration(trial, parties);
            if (generation !== null && generation !== activeGenerationOnPredecessor) {
                return generation;
            }
            assert.ok(Date.now() < deadline, 'The client snapshot names the generation of the socket on B');
            await pauseFor(25);
        }
    }

    /** Two fresh sessions in the trial's workspace. */
    async #connectParties(
        trial: SessionOwnershipClusterScenario.Trial
    ): Promise<SessionOwnershipClusterScenario.Parties> {
        const recipient = await this.#login('alice', `${trial.scenario} recipient`);
        const senderSession = await this.#login('bob', `${trial.scenario} sender`);
        return {
            recipient,
            predecessor: await this.#openSocket(trial, recipient, 'A'),
            senderSession,
            sender: await this.#openSocket(trial, senderSession, 'A')
        };
    }

    async #login(principal: 'alice' | 'bob', label: string): Promise<ProofSession> {
        const apiBaseUrl = this.#input.plans[0]!.baseUrl;
        return await this.#api.login({ label, principal, apiBaseUrl, wsBaseUrl: apiBaseUrl.replace(/^http/, 'ws') });
    }

    /**
     * Each connect spends a ticket of its own; the session id stays the one its login issued. The socket joins the
     * trial before its upgrade settles, so the run releases it whatever the upgrade does.
     */
    async #connectSocket(
        trial: SessionOwnershipClusterScenario.Trial,
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<SessionOwnershipProofSocket> {
        const plan = this.#input.plans[PROCESSES.indexOf(apiProcess)]!;
        const socket = await SessionOwnershipProofSocket.connect({
            api: this.#api,
            session: { ...session, wsBaseUrl: plan.baseUrl.replace(/^http/, 'ws') },
            scope: trial.scope,
            process: apiProcess
        });
        trial.sockets.push(socket);
        return socket;
    }

    /** A socket the scenario needs open: a refused upgrade is a setup failure. */
    async #openSocket(
        trial: SessionOwnershipClusterScenario.Trial,
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<SessionOwnershipProofSocket> {
        const socket = await this.#connectSocket(trial, session, apiProcess);
        assert.deepEqual(await socket.settleOpen(), 'open', `The server opens ${session.label} on ${apiProcess}`);
        return socket;
    }

    /** Upgrades that race for one session: each ends open or refused, and only one that times out throws. */
    async #openSimultaneously(
        trial: SessionOwnershipClusterScenario.Trial,
        session: ProofSession,
        apiProcesses: readonly SessionOwnershipProofSocket.Process[]
    ): Promise<readonly SessionOwnershipProofSocket[]> {
        const connects = await Promise.allSettled(
            apiProcesses.map((apiProcess) => this.#connectSocket(trial, session, apiProcess))
        );
        const sockets = connects.map((connect) => {
            if (connect.status === 'rejected') {
                throw toError(connect.reason);
            }
            return connect.value;
        });
        for (const open of await Promise.allSettled(sockets.map((socket) => socket.settleOpen()))) {
            if (open.status === 'rejected') {
                throw toError(open.reason);
            }
        }
        return sockets;
    }

    /** The generation the recipient's durable client snapshot names as the session's active connection. */
    async #readActiveGeneration(
        trial: SessionOwnershipClusterScenario.Trial,
        { recipient }: SessionOwnershipClusterScenario.Parties
    ): Promise<string | null> {
        const { scope } = trial;
        const response = await fetch(
            `${recipient.apiBaseUrl}/api/state/apps/${scope.applicationId}/workspaces/${scope.workspaceId}` +
                `/clients/${recipient.clientId}`,
            { headers: { Authorization: `Bearer ${recipient.accessToken}`, 'x-client-id': recipient.clientId } }
        );
        assert.deepEqual(response.status, 200, 'The recipient reads its own client snapshot');
        const snapshot = parseAuthoritativeClientSnapshot(await response.text(), scope);
        const session = snapshot.activeSessions.find((candidate) =>
            candidate.sessionId === recipient.sessionId && candidate.status === 'active'
        );
        return session?.generationId ?? null;
    }

    /**
     * Sends one batch from the sender's socket on A, waits until the plan calls it settled or its time ran out,
     * then watches the quiet window and records what each of the recipient's sockets took. A signal the sender's
     * server refused observes nothing about the recipient: it throws, as a setup failure.
     */
    async #sendBatch(
        trial: SessionOwnershipClusterScenario.Trial,
        parties: SessionOwnershipClusterScenario.Parties,
        plan: SessionOwnershipClusterScenario.BatchPlan
    ): Promise<SessionOwnershipSignalBatch.Observation> {
        const batch = SessionOwnershipSignalBatch.send({
            phase: plan.phase,
            signalCount: SIGNALS_PER_BATCH,
            sender: parties.sender,
            senderSessionId: parties.senderSession.sessionId,
            recipientSessionId: parties.recipient.sessionId
        });
        await waitForOutcome(() => plan.isSettled(batch), plan.timeoutMs);
        await pauseFor(QUIET_WINDOW_MS);
        const observation = batch.toObservation(plan.recipientSockets);
        trial.batches.push(observation);
        // The relay sends no NACK for a signal it could not deliver, so a NACK here is the sender's own refusal.
        // A view that NACKs a signal it drops on an uncertain route needs this check to tell the two apart.
        assert.deepEqual(batch.getRefusedMessageIds(), [], 'The server admits every signal of the sender');
        return observation;
    }

    /**
     * Eventual recovery: settled batches, each under new message ids, until one arrives whole on a socket that
     * stayed open or the batch limit is reached. Answers whether one did.
     */
    async #sendUntilWhole(
        trial: SessionOwnershipClusterScenario.Trial,
        parties: SessionOwnershipClusterScenario.Parties,
        sockets: Readonly<Record<'survivors' | 'retired', readonly SessionOwnershipProofSocket[]>>
    ): Promise<boolean> {
        const survivorProcesses = sockets.survivors.map((socket) => socket.process);
        for (let attempt = 0; attempt < RECOVERY_BATCH_LIMIT; attempt += 1) {
            const batch = await this.#sendBatch(trial, parties, {
                phase: 'settled',
                recipientSockets: [...sockets.retired, ...sockets.survivors],
                isSettled: (sent) => sockets.survivors.some((socket) => sent.isWholeOn(socket)),
                timeoutMs: SIGNAL_DELIVERY_TIMEOUT_MS
            });
            const whole = batch.deliveries.some((delivery) =>
                survivorProcesses.includes(delivery.process) && delivery.distinctSignals === batch.signalsSent
            );
            if (whole) {
                return true;
            }
        }
        return false;
    }

    async #writeEvidence(results: readonly SessionOwnershipClusterScenario.Result[]): Promise<void> {
        await writeFile(
            `${this.#input.artifactDir}/session-ownership-cluster-proof.json`,
            JSON.stringify(
                {
                    status: results.every((result) => toVerdict(result) === 'PASS') ? 'passed' : 'failed',
                    processes: this.#input.plans.map((plan, index) => ({ process: PROCESSES[index], port: plan.port })),
                    results
                },
                null,
                2
            )
        );
    }
}

function toVerdict(result: SessionOwnershipClusterScenario.Result): 'PASS' | 'FAIL' | 'SETUP FAILED' {
    if (result.setupFailure !== null) {
        return 'SETUP FAILED';
    }
    return result.violations.length === 0 ? 'PASS' : 'FAIL';
}

function toFailureReport(failures: readonly SessionOwnershipClusterScenario.Result[], scenarioCount: number): string {
    return [
        `${failures.length} of ${scenarioCount} session ownership scenarios did not pass:`,
        ...failures.flatMap((failure) =>
            failure.setupFailure === null
                ? failure.violations.map((violation) => `  ${failure.scenario}: property violated: ${violation}`)
                : [`  ${failure.scenario}: setup failed, nothing judged: ${failure.setupFailure}`]
        )
    ].join('\n');
}

/** Whether `read` answered true before the time ran out; an outcome that never arrives is an observation, not an error. */
async function waitForOutcome(read: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!read()) {
        if (Date.now() >= deadline) {
            return false;
        }
        await pauseFor(25);
    }
    return true;
}

async function pauseFor(durationMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, durationMs));
}
