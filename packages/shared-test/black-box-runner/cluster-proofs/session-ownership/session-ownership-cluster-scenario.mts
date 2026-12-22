import { parseAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

const SIGNALS_PER_SCENARIO = 5;
/** How long the session's current socket has to take every signal before the counts are read. */
const SIGNAL_DELIVERY_TIMEOUT_MS = 5_000;
/** How long every socket is watched after delivery for a repeated or misdirected signal. */
const QUIET_WINDOW_MS = 1_000;
/**
 * How long the server has to close a socket its session left. The live-delivery plan leaves the reconnect bound to
 * a maintainer ruling; this value only separates "closed on handover" from "never closed".
 */
const HANDOVER_CLOSE_BOUND_MS = 5_000;
/** How long the server has to run the disconnect of a socket the proof closed late. */
const LATE_CLOSE_SETTLE_MS = 2_000;

const PROCESSES = ['A', 'B', 'C'] as const;

export namespace SessionOwnershipClusterScenario {
    export interface Input {
        readonly plans: readonly ManagedApiServerPlan[];
        readonly artifactDir: string;
    }

    export interface Result {
        readonly scenario: 'stale-socket' | 'simultaneous-reconnect' | 'delayed-close';
        readonly property: string;
        readonly signalsSent: number;
        /** When the session's later connect, or the last of its simultaneous ones, had opened. */
        readonly handoverAtEpochMs: number;
        readonly sockets: readonly SessionOwnershipProofSocket.Observation[];
        /** The delayed close's durable evidence; `null` for a scenario that closes no socket itself. */
        readonly lateClose: LateCloseReading | null;
        /** Each way the observed sockets depart from the property; none when it holds. */
        readonly violations: readonly string[];
    }

    /**
     * The connection generation the recipient's client snapshot names as active for the session, read before the
     * late close and after its disconnect ran; `null` when the snapshot names none.
     */
    export interface LateCloseReading {
        readonly activeGenerationBefore: string | null;
        readonly activeGenerationAfter: string | null;
    }
}

/** One scenario's two sessions: the recipient's first socket and the sender's only socket are both on A. */
interface Parties {
    readonly scope: StateScope;
    readonly recipient: ProofSession;
    readonly predecessor: SessionOwnershipProofSocket;
    readonly senderSession: ProofSession;
    readonly sender: SessionOwnershipProofSocket;
}

/**
 * States what a session's single connection owner must provide across three API processes: a socket the session
 * left takes no later signal and is closed by the server, and the session's one current socket takes each signal
 * once. Every scenario runs and is judged; the run fails afterwards, naming each property that did not hold.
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
    readonly #sockets: SessionOwnershipProofSocket[] = [];

    constructor(input: SessionOwnershipClusterScenario.Input) {
        this.#input = input;
    }

    async run(): Promise<void> {
        try {
            const results = [
                await this.#proveStaleSocket(),
                await this.#proveSimultaneousReconnect(),
                await this.#proveDelayedClose()
            ];
            await this.#writeEvidence(results);
            const failures = results.filter((result) => result.violations.length > 0);
            for (const result of results) {
                const verdict = result.violations.length === 0 ? 'PASS' : 'FAIL';
                console.log(`${verdict}: ${result.scenario}: ${result.property}`);
            }
            if (failures.length > 0) {
                throw new Error(toFailureReport(failures));
            }
        }
        finally {
            for (const socket of this.#sockets) {
                socket.close();
            }
        }
    }

    /** (a) The recipient connects on B while its socket on A stays open; the sender signals at once. */
    async #proveStaleSocket(): Promise<SessionOwnershipClusterScenario.Result> {
        const parties = await this.#connectParties('stale-socket');
        const successor = await this.#open(parties.recipient, 'B', parties.scope);
        const handoverAtEpochMs = Date.now();
        const signals = await this.#sendSignals(parties, [successor]);
        await waitForOutcome(() => !parties.predecessor.open, handoverAtEpochMs + HANDOVER_CLOSE_BOUND_MS - Date.now());
        const retired = parties.predecessor.toObservation(signals);
        const current = successor.toObservation(signals);
        return {
            scenario: 'stale-socket',
            property: 'the socket on A takes no signal sent after the connect on B and the server closes it; ' +
                'the socket on B takes each signal once',
            signalsSent: signals.size,
            handoverAtEpochMs,
            sockets: [retired, current],
            lateClose: null,
            violations: [
                ...computeRetiredSocketViolations(retired, signals.size),
                ...computeCurrentSocketViolations(current, signals.size)
            ]
        };
    }

    /** (b) The recipient on A connects on B and C at the same time; the sender signals once the bound has passed. */
    async #proveSimultaneousReconnect(): Promise<SessionOwnershipClusterScenario.Result> {
        const parties = await this.#connectParties('simultaneous-reconnect');
        const successors = await Promise.all([
            this.#open(parties.recipient, 'B', parties.scope),
            this.#open(parties.recipient, 'C', parties.scope)
        ]);
        const handoverAtEpochMs = Date.now();
        await waitForOutcome(
            () => !parties.predecessor.open && successors.filter((socket) => socket.open).length === 1,
            HANDOVER_CLOSE_BOUND_MS
        );
        const signals = await this.#sendSignals(parties, successors);
        const retired = parties.predecessor.toObservation(signals);
        const candidates = successors.map((socket) => socket.toObservation(signals));
        return {
            scenario: 'simultaneous-reconnect',
            property: 'one of the sockets on B and C stays open and takes each signal once; ' +
                'the server closes the other and the socket on A, and neither takes a signal',
            signalsSent: signals.size,
            handoverAtEpochMs,
            sockets: [retired, ...candidates],
            lateClose: null,
            violations: [
                ...computeRetiredSocketViolations(retired, signals.size),
                ...computeSingleOwnerViolations(candidates, signals.size)
            ]
        };
    }

    /** (c) The recipient connects on B, and only then closes its socket on A; the sender signals after that close ran. */
    async #proveDelayedClose(): Promise<SessionOwnershipClusterScenario.Result> {
        const parties = await this.#connectParties('delayed-close');
        const successor = await this.#open(parties.recipient, 'B', parties.scope);
        const handoverAtEpochMs = Date.now();
        const activeGenerationBefore = await this.#readActiveGeneration(parties);
        parties.predecessor.close('session-ownership-late-close');
        await waitForOutcome(() => parties.predecessor.closes.length > 0, HANDOVER_CLOSE_BOUND_MS);
        await pauseFor(LATE_CLOSE_SETTLE_MS);
        const lateClose = { activeGenerationBefore, activeGenerationAfter: await this.#readActiveGeneration(parties) };
        const signals = await this.#sendSignals(parties, [successor]);
        const current = successor.toObservation(signals);
        return {
            scenario: 'delayed-close',
            property: 'the late close of the socket on A leaves the session connected under the generation of its ' +
                'socket on B, which stays open and takes each signal once',
            signalsSent: signals.size,
            handoverAtEpochMs,
            sockets: [parties.predecessor.toObservation(signals), current],
            lateClose,
            violations: [
                ...computeLateCloseViolations(lateClose),
                ...computeCurrentSocketViolations(current, signals.size)
            ]
        };
    }

    /** A fresh workspace and two fresh sessions, so no scenario meets the sockets of another. */
    async #connectParties(scenario: SessionOwnershipClusterScenario.Result['scenario']): Promise<Parties> {
        const scope = { applicationId: 'session-ownership-proof', workspaceId: crypto.randomUUID() };
        const recipient = await this.#login('alice', `${scenario} recipient`);
        const senderSession = await this.#login('bob', `${scenario} sender`);
        return {
            scope,
            recipient,
            predecessor: await this.#open(recipient, 'A', scope),
            senderSession,
            sender: await this.#open(senderSession, 'A', scope)
        };
    }

    async #login(principal: 'alice' | 'bob', label: string): Promise<ProofSession> {
        const apiBaseUrl = this.#input.plans[0]!.baseUrl;
        return await this.#api.login({ label, principal, apiBaseUrl, wsBaseUrl: apiBaseUrl.replace(/^http/, 'ws') });
    }

    /** Each connect spends a ticket of its own; the session id stays the one its login issued. */
    async #open(
        session: ProofSession,
        process: SessionOwnershipProofSocket.Process,
        scope: StateScope
    ): Promise<SessionOwnershipProofSocket> {
        const plan = this.#input.plans[PROCESSES.indexOf(process)]!;
        const socket = await SessionOwnershipProofSocket.open({
            api: this.#api,
            session: { ...session, wsBaseUrl: plan.baseUrl.replace(/^http/, 'ws') },
            scope,
            process
        });
        this.#sockets.push(socket);
        return socket;
    }

    /** The generation the recipient's durable client snapshot names as the session's active connection. */
    async #readActiveGeneration(parties: Parties): Promise<string | null> {
        const { recipient, scope } = parties;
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
     * Sends the scenario's signals from the sender's socket on A, waits until one of the sockets expected to own the
     * session took them all or the delivery time ran out, then watches the quiet window. Answers the message ids. A
     * signal the sender's server refused is a broken setup, not an observation, and throws.
     */
    async #sendSignals(
        parties: Parties,
        expectedOwners: readonly SessionOwnershipProofSocket[]
    ): Promise<ReadonlySet<string>> {
        const messageIds = new Set<string>();
        for (let index = 0; index < SIGNALS_PER_SCENARIO; index += 1) {
            messageIds.add(parties.sender.sendSignal(toIceCandidateSignal(parties, index)).id.msgId);
        }
        await waitForOutcome(
            () => expectedOwners.some((socket) => socket.signalFrames(messageIds).length >= messageIds.size),
            SIGNAL_DELIVERY_TIMEOUT_MS
        );
        await pauseFor(QUIET_WINDOW_MS);
        const refused = parties.sender.refusedMessageIds().filter((messageId) => messageIds.has(messageId));
        assert.deepEqual(refused, [], 'The server admits every signal of the sender; a refused signal proves nothing');
        return messageIds;
    }

    async #writeEvidence(results: readonly SessionOwnershipClusterScenario.Result[]): Promise<void> {
        await writeFile(
            `${this.#input.artifactDir}/session-ownership-cluster-proof.json`,
            JSON.stringify(
                {
                    status: results.every((result) => result.violations.length === 0) ? 'passed' : 'failed',
                    processes: this.#input.plans.map((plan, index) => ({ process: PROCESSES[index], port: plan.port })),
                    results
                },
                null,
                2
            )
        );
    }
}

/** A socket its session left: it takes none of the later signals and the server has closed it. */
function computeRetiredSocketViolations(
    socket: SessionOwnershipProofSocket.Observation,
    signalsSent: number
): readonly string[] {
    const violations: string[] = [];
    if (socket.signalFrames > 0) {
        violations.push(
            `the socket on ${socket.process} the session left received ${socket.signalFrames} frames for ` +
                `${socket.distinctSignals} of ${signalsSent} signals; expected none`
        );
    }
    if (!socket.closes.some((close) => close.closedBy === 'server')) {
        violations.push(
            `the socket on ${socket.process} the session left was not closed by the server within ` +
                `${HANDOVER_CLOSE_BOUND_MS} ms (${socket.open ? 'still open' : 'closed by the proof'})`
        );
    }
    return violations;
}

/** A late close of an earlier socket retires nothing: the session stays active under the generation it had. */
function computeLateCloseViolations(reading: SessionOwnershipClusterScenario.LateCloseReading): readonly string[] {
    if (reading.activeGenerationBefore === null) {
        return ['the client snapshot named no active connection for the session before the late close'];
    }
    return reading.activeGenerationAfter === reading.activeGenerationBefore
        ? []
        : [
            `the late close changed the session's active connection generation from ` +
            `${reading.activeGenerationBefore} to ${reading.activeGenerationAfter ?? 'none'}`
        ];
}

/** The session's current socket: open, with every signal exactly once. */
function computeCurrentSocketViolations(
    socket: SessionOwnershipProofSocket.Observation,
    signalsSent: number
): readonly string[] {
    const violations: string[] = [];
    if (!socket.open) {
        violations.push(`the session's socket on ${socket.process} is closed (${JSON.stringify(socket.closes)})`);
    }
    if (socket.signalFrames !== signalsSent || socket.distinctSignals !== signalsSent) {
        violations.push(
            `the session's socket on ${socket.process} received ${socket.signalFrames} frames for ` +
                `${socket.distinctSignals} of ${signalsSent} signals; expected each exactly once`
        );
    }
    return violations;
}

/** Of the sockets that connected at the same time, one is current and every other is retired. */
function computeSingleOwnerViolations(
    candidates: readonly SessionOwnershipProofSocket.Observation[],
    signalsSent: number
): readonly string[] {
    const open = candidates.filter((socket) => socket.open);
    if (open.length !== 1) {
        const counts = candidates
            .map((socket) => `${socket.process} ${socket.open ? 'open' : 'closed'} with ${socket.signalFrames} frames`)
            .join(', ');
        return [
            `${open.length} of ${candidates.length} simultaneous sockets are open after ${HANDOVER_CLOSE_BOUND_MS} ms; ` +
            `expected exactly one (${counts} for ${signalsSent} signals)`
        ];
    }
    return candidates.flatMap((socket) =>
        socket.open
            ? computeCurrentSocketViolations(socket, signalsSent)
            : computeRetiredSocketViolations(socket, signalsSent)
    );
}

function toFailureReport(failures: readonly SessionOwnershipClusterScenario.Result[]): string {
    return [
        `${failures.length} session ownership ${failures.length === 1 ? 'property does' : 'properties do'} not hold:`,
        ...failures.flatMap((failure) => failure.violations.map((violation) => `  ${failure.scenario}: ${violation}`))
    ].join('\n');
}

/** The signal a browser sends for one gathered candidate; the relay reads only its identities. */
function toIceCandidateSignal(parties: Parties, index: number): QRtcSignalingMessage {
    return {
        channel: 'RtcSignal',
        type: 'Signal',
        fromId: parties.senderSession.sessionId,
        toId: parties.recipient.sessionId,
        sessionId: parties.senderSession.sessionId,
        token: 'session-ownership-proof',
        signalType: 'IceCandidate',
        connectionGeneration: 1,
        payload: {
            description: null,
            candidate: {
                candidate: `candidate:${index} 1 udp 2122260223 192.0.2.1 ${50_000 + index} typ host`,
                sdpMid: '0',
                sdpMLineIndex: 0
            }
        }
    };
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
