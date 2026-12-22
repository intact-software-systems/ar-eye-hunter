import { parseAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import assert from 'node:assert/strict';
import type {
    ManagedApiServerLifecycleControls,
    ManagedApiServerPlan
} from '../../managed-api/with-managed-api-server-plans.mts';
import type { ApiV1RtcTopologyProofApi, ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ProofDatabaseRelay } from './proof-database-relay.mts';
import { SESSION_OWNERSHIP_PROCESSES, SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

const SIGNALS_PER_BATCH = 5;
/** How long a settled batch has to arrive whole on the session's current socket before the counts are read. */
const SIGNAL_DELIVERY_TIMEOUT_MS = 5_000;
/** How long every socket is watched after a batch for a repeated or misdirected signal. */
const QUIET_WINDOW_MS = 1_000;
/** How many settled batches a recovery may take before one arrives whole on a socket that stayed open. */
const RECOVERY_BATCH_LIMIT = 3;

export namespace SessionOwnershipTrial {
    export interface Input {
        readonly scenario: string;
        readonly api: ApiV1RtcTopologyProofApi;
        /** In process order: the first plan is A. */
        readonly plans: readonly ManagedApiServerPlan[];
        readonly controls: ManagedApiServerLifecycleControls;
        readonly databaseRelay: ProofDatabaseRelay;
        /** How long after a process last renewed its lease the others have provably counted it lost. */
        readonly holderLossBoundMs: number;
    }

    /** Where a scenario's two sessions first connect. */
    export interface Placement {
        readonly recipientOn: SessionOwnershipProofSocket.Process;
        readonly senderOn: SessionOwnershipProofSocket.Process;
    }

    /** One scenario's two sessions: the recipient's first socket and the sender's only socket. */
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
        /**
         * What a signal the sender's own server refused means: `fails-setup` where the server owes admission, so a
         * refusal observes nothing about the recipient; `allowed` where a correct server may refuse.
         */
        readonly senderRefusal: 'fails-setup' | 'allowed';
    }

    /** The recipient's sockets of a recovery: those expected to own the session, and those it left. */
    export interface Recipients {
        readonly survivors: readonly SessionOwnershipProofSocket[];
        readonly retired: readonly SessionOwnershipProofSocket[];
    }

    export interface SentBatch {
        readonly batch: SessionOwnershipSignalBatch;
        readonly recipientSockets: readonly SessionOwnershipProofSocket[];
    }

    /** A measurement a scenario adds to its evidence beside the sockets and batches. */
    export type Reading = string | number | null;

    /** What a trial observed, read when it is asked: a signal that arrives late still counts. */
    export interface Evidence {
        /** When the session's later connect, or the last of its simultaneous ones, had settled; `null` before it. */
        readonly handoverAtEpochMs: number | null;
        readonly sockets: readonly SessionOwnershipProofSocket.State[];
        readonly batches: readonly SessionOwnershipSignalBatch.Observation[];
        readonly readings: Readonly<Record<string, Reading>>;
    }
}

/**
 * One scenario's hold on the cluster: a workspace of its own, the sockets and batches it made, and the process
 * faults it applied. It stays readable when the scenario throws part-way, and gives the cluster back whole.
 */
export class SessionOwnershipTrial {
    readonly scope: StateScope = { applicationId: 'session-ownership-proof', workspaceId: crypto.randomUUID() };
    readonly #input: SessionOwnershipTrial.Input;
    readonly #sockets: SessionOwnershipProofSocket[] = [];
    readonly #sent: SessionOwnershipTrial.SentBatch[] = [];
    #handoverAtEpochMs: number | null = null;
    #readings: Readonly<Record<string, SessionOwnershipTrial.Reading>> = {};
    readonly #faulted = new Set<SessionOwnershipProofSocket.Process>();

    constructor(input: SessionOwnershipTrial.Input) {
        this.#input = input;
    }

    get holderLossBoundMs(): number {
        return this.#input.holderLossBoundMs;
    }

    /** Dates the handover at now, on the proof's clock. */
    setHandover(): number {
        this.#handoverAtEpochMs = Date.now();
        return this.#handoverAtEpochMs;
    }

    setReadings(readings: Readonly<Record<string, SessionOwnershipTrial.Reading>>): void {
        this.#readings = { ...this.#readings, ...readings };
    }

    /** Every batch as its recipient's sockets hold it now. */
    getBatches(): readonly SessionOwnershipSignalBatch.Observation[] {
        return this.#sent.map((sent) => sent.batch.toObservation(sent.recipientSockets));
    }

    toEvidence(): SessionOwnershipTrial.Evidence {
        return {
            handoverAtEpochMs: this.#handoverAtEpochMs,
            sockets: structuredClone(this.#sockets.map((socket) => socket.toState())),
            batches: this.getBatches(),
            readings: this.#readings
        };
    }

    /** Two fresh sessions in the trial's workspace, each with one open socket. */
    async connectParties(placement: SessionOwnershipTrial.Placement): Promise<SessionOwnershipTrial.Parties> {
        const recipient = await this.login('alice', 'recipient');
        const senderSession = await this.login('bob', 'sender');
        return {
            recipient,
            predecessor: await this.openSocket(recipient, placement.recipientOn),
            senderSession,
            sender: await this.openSocket(senderSession, placement.senderOn)
        };
    }

    /** A fresh session of the principal, logged in on A. */
    async login(principal: 'alice' | 'bob', role: string): Promise<ProofSession> {
        const apiBaseUrl = this.#toPlan('A').baseUrl;
        const label = `${this.#input.scenario} ${role}`;
        return await this.#input.api.login({
            label,
            principal,
            apiBaseUrl,
            wsBaseUrl: apiBaseUrl.replace(/^http/, 'ws')
        });
    }

    /** A socket the scenario needs open: a refused upgrade is a setup failure. */
    async openSocket(
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<SessionOwnershipProofSocket> {
        const socket = await this.#connectSocket(session, apiProcess);
        assert.deepEqual(await socket.settleOpen(), 'open', `The server opens ${session.label} on ${apiProcess}`);
        return socket;
    }

    /** Upgrades that race for one session: each ends open or refused, and only one that times out throws. */
    async openSimultaneously(
        session: ProofSession,
        apiProcesses: readonly SessionOwnershipProofSocket.Process[]
    ): Promise<readonly SessionOwnershipProofSocket[]> {
        const connects = await Promise.allSettled(
            apiProcesses.map((apiProcess) => this.#connectSocket(session, apiProcess))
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

    /** The generation the session's durable client snapshot names as its active connection, read on one process. */
    async readActiveGeneration(
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<string | null> {
        const response = await fetch(
            `${
                this.#toPlan(apiProcess).baseUrl
            }/api/state/apps/${this.scope.applicationId}/workspaces/${this.scope.workspaceId}` +
                `/clients/${session.clientId}`,
            { headers: toAuthHeaders(session) }
        );
        assert.deepEqual(response.status, 200, 'The session reads its own client snapshot');
        const snapshot = parseAuthoritativeClientSnapshot(await response.text(), this.scope);
        const active = snapshot.activeSessions.find((candidate) =>
            candidate.sessionId === session.sessionId && candidate.status === 'active'
        );
        return active?.generationId ?? null;
    }

    /** Logs the session out, as the auth logout proof does; answers when the server reported it effective. */
    async writeLogout(session: ProofSession): Promise<number> {
        const path = toApiMutationRequestPath('/api/auth/logout', `session-ownership-${crypto.randomUUID()}`);
        const response = await fetch(`${session.apiBaseUrl}${path}`, {
            method: 'POST',
            headers: toAuthHeaders(session)
        });
        assert.deepEqual(response.status, 200, 'The server logs the session out');
        assert.deepEqual(await response.json(), { loggedOut: true });
        return Date.now();
    }

    /**
     * Sends one batch from the sender's socket, waits until the plan calls it settled or its time ran out, then
     * watches the quiet window. A signal the sender's server refused observes nothing about the recipient: it
     * throws, as a setup failure, after the batch is on record.
     */
    async sendBatch(
        parties: SessionOwnershipTrial.Parties,
        plan: SessionOwnershipTrial.BatchPlan
    ): Promise<SessionOwnershipSignalBatch.Observation> {
        const batch = SessionOwnershipSignalBatch.send({
            phase: plan.phase,
            signalCount: SIGNALS_PER_BATCH,
            sender: parties.sender,
            senderSessionId: parties.senderSession.sessionId,
            recipientSessionId: parties.recipient.sessionId
        });
        this.#sent.push({ batch, recipientSockets: plan.recipientSockets });
        await waitForOutcome(() => plan.isSettled(batch), plan.timeoutMs);
        await pauseFor(QUIET_WINDOW_MS);
        // The relay sends no NACK for a signal it could not deliver, so a NACK here is the sender's own refusal.
        // A view that NACKs a signal it drops on an uncertain route needs this check to tell the two apart.
        if (plan.senderRefusal === 'fails-setup') {
            assert.deepEqual(batch.getRefusedMessageIds(), [], 'The server admits every signal of the sender');
        }
        return batch.toObservation(plan.recipientSockets);
    }

    /**
     * Eventual recovery: settled batches, each under new message ids, until one arrives whole on a socket that
     * stayed open or the batch limit is reached. Answers whether one did.
     */
    async sendUntilWhole(
        parties: SessionOwnershipTrial.Parties,
        recipients: SessionOwnershipTrial.Recipients
    ): Promise<boolean> {
        const survivorProcesses = recipients.survivors.map((socket) => socket.process);
        for (let attempt = 0; attempt < RECOVERY_BATCH_LIMIT; attempt += 1) {
            const batch = await this.sendBatch(parties, {
                phase: 'settled',
                recipientSockets: [...recipients.retired, ...recipients.survivors],
                isSettled: (sent) => recipients.survivors.some((socket) => sent.isWholeOn(socket)),
                timeoutMs: SIGNAL_DELIVERY_TIMEOUT_MS,
                senderRefusal: 'fails-setup'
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

    /** Pauses the process (SIGSTOP): it keeps its sockets and its database sessions and runs nothing. */
    async suspend(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        this.#faulted.add(apiProcess);
        await this.#input.controls.suspend(this.#toPlan(apiProcess).port);
    }

    async resume(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        await this.#input.controls.resume(this.#toPlan(apiProcess).port);
    }

    /** Kills the process: its sockets close without a close frame. */
    async crash(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        this.#faulted.add(apiProcess);
        await this.#input.controls.stop(this.#toPlan(apiProcess).port, 'crash');
    }

    /** Starts a stopped process again as it was planned, under a log of its own; resolves once it is ready. */
    async restart(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        await this.#start(apiProcess, this.#toPlan(apiProcess).env);
    }

    /**
     * Restarts the process behind the proof's database relay, where it stays until the trial is released. Its
     * sockets close with it, so a scenario does this before it connects anything.
     */
    async routeThroughDatabaseRelay(apiProcess: SessionOwnershipProofSocket.Process): Promise<void> {
        const plan = this.#toPlan(apiProcess);
        this.#faulted.add(apiProcess);
        await this.#input.controls.stop(plan.port, 'graceful');
        const relayedUrl = this.#input.databaseRelay.toRelayedUrl(plan.env.DATABASE_URL!);
        await this.#start(apiProcess, { ...plan.env, DATABASE_URL: relayedUrl });
    }

    /** Partitions every process behind the relay from the database until the trial is released. */
    cutDatabaseRelay(): number {
        this.#input.databaseRelay.cut();
        return Date.now();
    }

    /**
     * Closes the trial's sockets and gives back a whole cluster. Each process the trial faulted is started afresh
     * as it was planned: one that lost its lease while paused or partitioned stops itself, and the lifecycle
     * controls still report it running.
     */
    async release(): Promise<void> {
        for (const socket of this.#sockets) {
            socket.close();
        }
        this.#input.databaseRelay.restore();
        for (const apiProcess of this.#faulted) {
            const { port } = this.#toPlan(apiProcess);
            if (this.#input.controls.getState(port) === 'suspended') {
                await this.resume(apiProcess);
            }
            await this.#input.controls.stop(port, 'crash');
            await this.restart(apiProcess);
        }
    }

    /**
     * Each connect spends a ticket of its own, issued by the process it connects to, as a client that lost its
     * process would get one; the session id stays the one its login issued. The socket joins the trial before its
     * upgrade settles, so the trial releases it whatever the upgrade does.
     */
    async #connectSocket(
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process
    ): Promise<SessionOwnershipProofSocket> {
        const { baseUrl } = this.#toPlan(apiProcess);
        const socket = await SessionOwnershipProofSocket.connect({
            api: this.#input.api,
            session: { ...session, apiBaseUrl: baseUrl, wsBaseUrl: baseUrl.replace(/^http/, 'ws') },
            scope: this.scope,
            process: apiProcess
        });
        this.#sockets.push(socket);
        return socket;
    }

    async #start(apiProcess: SessionOwnershipProofSocket.Process, env: Record<string, string>): Promise<void> {
        const plan = this.#toPlan(apiProcess);
        const logPath = `${plan.logPath}.${this.#input.scenario}-${crypto.randomUUID().slice(0, 8)}`;
        await this.#input.controls.restart(plan.port, { ...plan, env, logPath });
    }

    #toPlan(apiProcess: SessionOwnershipProofSocket.Process): ManagedApiServerPlan {
        return this.#input.plans[SESSION_OWNERSHIP_PROCESSES.indexOf(apiProcess)]!;
    }
}

function toAuthHeaders(session: ProofSession): Record<string, string> {
    return { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
}
