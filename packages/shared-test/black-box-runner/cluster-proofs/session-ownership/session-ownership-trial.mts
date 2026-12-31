import { AppTopics } from '@shared/api/api-config.ts';
import { parseAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import assert from 'node:assert/strict';
import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import type { ApiV1RtcTopologyProofApi, ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { PROOF_DIRECT_MESSAGE_KINDS } from '../rtc-signals/create-proof-direct-message.mts';
import { SessionOwnershipMessageBatch } from './session-ownership-message-batch.mts';
import { SessionOwnershipProcessFaults } from './session-ownership-process-faults.mts';
import type { SessionOwnershipProofPostgres } from './session-ownership-proof-postgres.mts';
import { SESSION_OWNERSHIP_PROCESSES, SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionRouteClaimLog } from './session-route-claim-log.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** Five of each kind, one kind after the other. */
const KINDS_OF_A_BATCH = PROOF_DIRECT_MESSAGE_KINDS.flatMap((kind) => Array.from({ length: 5 }, () => kind));
/** How long a settled batch has to arrive whole on the session's current socket before the counts are read. */
const MESSAGE_DELIVERY_TIMEOUT_MS = 5_000;
/** How long every socket is watched after a batch for a repeated or misdirected message. */
const QUIET_WINDOW_MS = 1_000;
/** How many settled batches a recovery may take before one arrives whole on a socket that stayed open. */
const RECOVERY_BATCH_LIMIT = 3;
/** What a socket receives for its own connect. */
const CONNECT_FRAME_TOPICS = ['client-state.snapshot', 'client-state.event'];
const CONNECT_FRAMES_TIMEOUT_MS = 10_000;
/** How long a rename may stay unanswered: a scenario makes it while it has processes paused, so it must not hang. */
const PRINCIPAL_WRITE_TIMEOUT_MS = 5_000;
/** How long a held or refused connect waits before it is made again. */
const OPEN_RETRY_MS = 1_000;

export namespace SessionOwnershipTrial {
    export interface Input extends SessionOwnershipProcessFaults.Input {
        readonly api: ApiV1RtcTopologyProofApi;
        readonly claims: SessionRouteClaimLog;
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
        readonly phase: SessionOwnershipMessageBatch.Phase;
        readonly recipientSockets: readonly SessionOwnershipProofSocket[];
        readonly isSettled: (batch: SessionOwnershipMessageBatch) => boolean;
        readonly timeoutMs: number;
        /**
         * What a message the sender's own server refused means: `fails-setup` where the server owes admission, so a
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
        readonly batch: SessionOwnershipMessageBatch;
        readonly recipientSockets: readonly SessionOwnershipProofSocket[];
    }

    /** A measurement a scenario adds to its evidence beside the sockets and batches. */
    export type Reading = string | number | boolean | null | Readonly<Record<string, number>>;

    /** What a trial observed, read when it is asked: a message that arrives late still counts. */
    export interface Evidence {
        /** When the session's later connect, or the last of its simultaneous ones, had settled; `null` before it. */
        readonly handoverAtEpochMs: number | null;
        readonly sockets: readonly SessionOwnershipProofSocket.State[];
        readonly batches: readonly SessionOwnershipMessageBatch.Observation[];
        readonly readings: Readonly<Record<string, Reading>>;
        /** Parts of the property the scenario could not put to the server: neither held nor violated. */
        readonly notExercised: readonly string[];
    }
}

/**
 * One scenario's hold on the cluster: a workspace of its own, the sockets and batches it made, and the process
 * faults it applied. It stays readable when the scenario throws part-way, and gives the cluster back whole.
 */
export class SessionOwnershipTrial {
    readonly scope: StateScope = { applicationId: 'session-ownership-proof', workspaceId: crypto.randomUUID() };
    /** The room every message of the trial names: each session the trial logs in is live in its presence (D1256). */
    readonly room: GroupRef = { ...this.scope, groupId: 'session-ownership-room' };
    readonly #roomMembers = new Set<string>();
    readonly #input: SessionOwnershipTrial.Input;
    readonly #sockets: SessionOwnershipProofSocket[] = [];
    readonly #sent: SessionOwnershipTrial.SentBatch[] = [];
    #handoverAtEpochMs: number | null = null;
    #readings: Readonly<Record<string, SessionOwnershipTrial.Reading>> = {};
    readonly #notExercised: string[] = [];
    readonly faults: SessionOwnershipProcessFaults;

    constructor(input: SessionOwnershipTrial.Input) {
        this.#input = input;
        this.faults = new SessionOwnershipProcessFaults(input);
    }

    get database(): SessionOwnershipProofPostgres {
        return this.#input.database;
    }

    get claims(): SessionRouteClaimLog {
        return this.#input.claims;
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

    /** Records a part of the property the scenario could not put to the server. */
    addNotExercised(part: string): void {
        this.#notExercised.push(part);
    }

    /** Every batch as its recipient's sockets hold it now. */
    getBatches(): readonly SessionOwnershipMessageBatch.Observation[] {
        return this.#sent.map((sent) => sent.batch.toObservation(sent.recipientSockets));
    }

    toEvidence(): SessionOwnershipTrial.Evidence {
        return {
            handoverAtEpochMs: this.#handoverAtEpochMs,
            sockets: structuredClone(this.#sockets.map((socket) => socket.toState())),
            batches: this.getBatches(),
            readings: this.#readings,
            notExercised: [...this.#notExercised]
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

    /** A fresh session of the principal, logged in on A and live in the trial's room before any socket of it opens. */
    async login(principal: 'alice' | 'bob', role: string): Promise<ProofSession> {
        const apiBaseUrl = this.#toPlan('A').baseUrl;
        const label = `${this.#input.scenario} ${role}`;
        const session = await this.#input.api.login({
            label,
            principal,
            apiBaseUrl,
            wsBaseUrl: apiBaseUrl.replace(/^http/, 'ws')
        });
        await this.#joinRoom(session);
        return session;
    }

    /** The first session creates the room; each principal is activated once, and each session connects its presence. */
    async #joinRoom(actor: ProofSession): Promise<void> {
        const room = { ...this.room, proofId: `${this.scope.workspaceId}-room` };
        if (this.#roomMembers.size === 0) {
            await this.#input.api.createGroup({ ...room, owner: actor });
        }
        if (!this.#roomMembers.has(actor.clientId)) {
            await this.#input.api.activateMember({ ...room, actor, memberClientId: actor.clientId });
            this.#roomMembers.add(actor.clientId);
        }
        // The proof API keys the request by the actor's label, and a request id admits no space.
        await this.#input.api.connectPresence({ ...room, actor: { ...actor, label: actor.sessionId } });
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

    /**
     * A socket on a process that may hold the session back until it is safe to take over: a connect that is
     * refused, closed or left pending is made again, a second apart, until one opens or the deadline passed.
     */
    async openSocketBy(
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process,
        deadlineEpochMs: number
    ): Promise<SessionOwnershipProofSocket> {
        while (true) {
            const outcome = await this.#connectSocket(session, apiProcess)
                .then((socket) => socket.settleOpen().then((opened) => (opened === 'open' ? socket : opened)))
                .catch(toError);
            if (outcome instanceof SessionOwnershipProofSocket) {
                return outcome;
            }
            assert.ok(Date.now() < deadlineEpochMs, `The server opens ${session.label} on ${apiProcess}: ${outcome}`);
            await pauseFor(OPEN_RETRY_MS);
        }
    }

    /** Waits for the frames of the socket's own connect, so a client-state frame it takes later is not one of them. */
    async settleConnectFrames(socket: SessionOwnershipProofSocket): Promise<void> {
        const arrived = await waitForOutcome(
            () => CONNECT_FRAME_TOPICS.every((topicId) => socket.getFramePositions(topicId).length > 0),
            CONNECT_FRAMES_TIMEOUT_MS
        );
        assert.ok(arrived, 'The socket received the snapshot and event of its own connect');
    }

    /**
     * Waits for the co-member views a socket is owed: a connect of a room co-member's session stores one row, that
     * principal's view, addressed to the sessions of the room's other principals by the connection each then has.
     * Until they arrived, a client-state frame the socket takes may be one of them and not a row stored after the
     * scenario's next step.
     */
    async settleCoMemberViews(socket: SessionOwnershipProofSocket, coMemberConnects: number): Promise<void> {
        const arrived = await waitForOutcome(
            () => socket.getFramePositions(AppTopics.clientStateCoMemberView).length >= coMemberConnects,
            CONNECT_FRAMES_TIMEOUT_MS
        );
        assert.ok(arrived, `The socket received the co-member view of each of ${coMemberConnects} co-member connects`);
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

    /**
     * Renames the session's principal through one process: a client-state write stored for the session itself. A
     * request the process does not answer in time is thrown, as a setup failure of the scenario.
     */
    async writePrincipalDisplayName(
        session: ProofSession,
        apiProcess: SessionOwnershipProofSocket.Process,
        displayName: string
    ): Promise<void> {
        const response = await this.#input.api.writePrincipalDisplayName({
            session,
            scope: this.scope,
            displayName,
            requestId: `session-ownership-${crypto.randomUUID()}`,
            apiBaseUrl: this.#toPlan(apiProcess).baseUrl,
            signal: AbortSignal.timeout(PRINCIPAL_WRITE_TIMEOUT_MS)
        }).catch((cause) => {
            throw new Error(`${apiProcess} did not answer the rename of the principal of ${session.label}`, { cause });
        });
        assert.deepEqual(response.status, 200, `The server renames the principal of ${session.label} on ${apiProcess}`);
        await response.body?.cancel();
    }

    /** Logs the session out on A, as the auth logout proof does; answers when the server reported it effective. */
    async writeLogout(session: ProofSession): Promise<number> {
        const requestId = `session-ownership-${crypto.randomUUID()}`;
        const response = await this.#input.api.writeLogout(session, requestId, this.#toPlan('A').baseUrl);
        assert.deepEqual(response.status, 200, 'The server logs the session out');
        assert.deepEqual(await response.json(), { loggedOut: true });
        return Date.now();
    }

    /**
     * Sends one batch from the sender's socket, waits until the plan calls it settled or its time ran out, then
     * watches the quiet window. A message the sender's server refused observes nothing about the recipient: it
     * throws, as a setup failure, after the batch is on record.
     */
    async sendBatch(
        parties: SessionOwnershipTrial.Parties,
        plan: SessionOwnershipTrial.BatchPlan
    ): Promise<SessionOwnershipMessageBatch.Observation> {
        // A closed sender observes nothing about the recipient: a setup failure, never a violation.
        assert.ok(parties.sender.open, `The socket of ${parties.senderSession.label} is open to send`);
        const batch = SessionOwnershipMessageBatch.send({
            phase: plan.phase,
            kinds: KINDS_OF_A_BATCH,
            sender: parties.sender,
            senderSessionId: parties.senderSession.sessionId,
            recipientSessionId: parties.recipient.sessionId,
            room: this.room
        });
        this.#sent.push({ batch, recipientSockets: plan.recipientSockets });
        await waitForOutcome(() => plan.isSettled(batch), plan.timeoutMs);
        await pauseFor(QUIET_WINDOW_MS);
        // The relay sends no NACK for a message it could not deliver, so a NACK here is the sender's own refusal.
        // A view that NACKs a message it drops on an uncertain route needs this check to tell the two apart.
        if (plan.senderRefusal === 'fails-setup') {
            assert.deepEqual(batch.getRefusedMessageIds(), [], 'The server admits every message of the sender');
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
                timeoutMs: MESSAGE_DELIVERY_TIMEOUT_MS,
                senderRefusal: 'fails-setup'
            });
            const whole = batch.deliveries.some((delivery) =>
                survivorProcesses.includes(delivery.process) && delivery.distinctMessages === batch.messagesSent
            );
            if (whole) {
                return true;
            }
        }
        return false;
    }

    /** Closes the trial's sockets and gives back a whole cluster. */
    async release(): Promise<void> {
        for (const socket of this.#sockets) {
            socket.close();
        }
        await this.faults.restore();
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

    #toPlan(apiProcess: SessionOwnershipProofSocket.Process): ManagedApiServerPlan {
        return this.#input.plans[SESSION_OWNERSHIP_PROCESSES.indexOf(apiProcess)]!;
    }
}

function toAuthHeaders(session: ProofSession): Record<string, string> {
    return { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
}
