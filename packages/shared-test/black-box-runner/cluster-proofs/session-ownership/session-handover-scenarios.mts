import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import {
    createRallarCrdtCatchUpRequestEnvelope,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID
} from '@shared/crdt/crdt-durable-log.ts';
import { RALLAR_CRDT_APP_TOPIC_ID } from '@shared/crdt/crdt-types.ts';
import assert from 'node:assert/strict';
import type { ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { computeSessionOwnershipViolations } from './compute-session-ownership-violations.mts';
import { readSessionGeneration } from './read-session-generation.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** How long the late close and its disconnect have to run once A runs again. */
const LATE_DISCONNECT_TIMEOUT_MS = 10_000;

/** The recipient's first socket and the sender's only socket are both on A. */
const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'A', senderOn: 'A' };

/**
 * (a) The recipient connects on B while its socket on A stays open. The handover batch leaves at once and is held
 * only to at-most-once; settled batches leave once the server closed the socket on A, or once the bound passed
 * without that close, so what the socket on A then still takes is on record. A view that answers the
 * sender with a NACK for a message it drops while the route is uncertain makes the handover batch a setup failure
 * as written: that batch must then allow the sender's refusal.
 */
async function proveStaleSocket(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const successor = await trial.openSocket(parties.recipient, 'B');
    const handoverAtEpochMs = trial.setHandover();
    await trial.sendBatch(parties, {
        phase: 'handover',
        recipientSockets: [parties.predecessor, successor],
        isSettled: () => parties.predecessor.closedByServer,
        timeoutMs: SESSION_RETIREMENT_BOUND_MS,
        senderRefusal: 'fails-setup'
    });
    const successors = [successor.toState()];
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [parties.predecessor] });
    return computeSessionOwnershipViolations({
        handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState()],
        successors,
        batches: trial.getBatches(),
        recovered,
        lateClose: null
    });
}

/**
 * (b) The recipient on A connects on B and C at the same time; the server may refuse or close the loser at once.
 * After the bound, settled batches are sent until one arrives whole on a socket that stayed open.
 */
async function proveSimultaneousReconnect(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const candidates = await trial.openSimultaneously(parties.recipient, ['B', 'C']);
    const handoverAtEpochMs = trial.setHandover();
    await waitForOutcome(
        () => parties.predecessor.closedByServer && candidates.filter((socket) => socket.open).length === 1,
        SESSION_RETIREMENT_BOUND_MS
    );
    const successors = candidates.map((socket) => socket.toState());
    const recovered = await trial.sendUntilWhole(parties, {
        survivors: candidates.filter((socket) => socket.open),
        retired: [parties.predecessor, ...candidates.filter((socket) => !socket.open)]
    });
    return computeSessionOwnershipViolations({
        handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState()],
        successors,
        batches: trial.getBatches(),
        recovered,
        lateClose: null
    });
}

/** How long the server's answer has to arrive on the socket that asked. */
const OWN_UNICAST_TIMEOUT_MS = 3_000;

interface SessionOwnUnicastInput {
    readonly trial: SessionOwnershipTrial;
    readonly session: ProofSession;
    /** The session's newest socket, which asks. */
    readonly successor: SessionOwnershipProofSocket;
    /** The socket the session left, still open on a process that cannot answer for it. */
    readonly predecessor: SessionOwnershipProofSocket;
}

/** Counts, when called, the answers each socket has taken: a late one on the socket the session left still shows. */
type ReadSessionOwnUnicastViolations = () => readonly string[];

/**
 * The session asks, on its newest socket, for a CRDT catch-up of an empty document of its own principal. The server
 * answers the asking session with a live-only unicast of its own, which has no stored row: the process holding the
 * newest connection writes it there while it may still await the holder of the old one (D1254).
 */
async function askSessionOwnUnicast(input: SessionOwnUnicastInput): Promise<ReadSessionOwnUnicastViolations> {
    const { trial, session, successor, predecessor } = input;
    const requestId = `session-ownership-${crypto.randomUUID()}`;
    const request = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: session.sessionId,
        route: newALEventRoute(RALLAR_CRDT_APP_TOPIC_ID, session.clientId),
        scope: 'world',
        typeId: RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
        resource: createRallarCrdtCatchUpRequestEnvelope({
            requestId,
            document: {
                ...trial.scope,
                scope: 'principal',
                documentType: 'black-box-map',
                documentId: `session-ownership-${session.sessionId}`,
                principalId: session.clientId
            },
            replicaId: `session-ownership-${session.sessionId}`,
            createdAtEpochMs: Date.now(),
            afterSequence: 0
        })
    });
    const askedAtEpochMs = Date.now();
    successor.send(toALOutboundMessage(request, normalizeALQosPolicy(request).effective));
    const countAnswers = (socket: SessionOwnershipProofSocket) =>
        socket.frames.filter((frame) =>
            frame.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID && frame.payload.resource.includes(requestId)
        ).length;
    const hasArrived = await waitForOutcome(() => countAnswers(successor) > 0, OWN_UNICAST_TIMEOUT_MS);
    // Read on the proof's poll, so it is late by one poll interval at most.
    const ownUnicastArrivalMs = hasArrived ? Date.now() - askedAtEpochMs : null;
    return () => {
        const [onSuccessor, onPredecessor] = [countAnswers(successor), countAnswers(predecessor)];
        trial.setReadings({
            ownUnicastOnSuccessor: onSuccessor,
            ownUnicastOnPredecessor: onPredecessor,
            ownUnicastArrivalMs
        });
        return [
            ...(onSuccessor === 1
                ? []
                : [
                    `the server's own unicast arrived ${onSuccessor} times on the session's newest socket on ` +
                    `${successor.process} within ${OWN_UNICAST_TIMEOUT_MS} ms; expected once`
                ]),
            ...(onPredecessor === 0
                ? []
                : [
                    `the server's own unicast arrived ${onPredecessor} times on the socket on ${predecessor.process} ` +
                    'the session left; expected never'
                ])
        ];
    };
}

/**
 * (c) The disconnect of the socket on A runs only once B owns the session. A closes that socket itself at the
 * handover, so the proof pauses A first (SIGSTOP), connects the session on B, closes the socket on A, and only then
 * lets A run: A takes the close, or B's claim, whichever it reads first, and either way enqueues the disconnect of a
 * generation the session left. The pause is far shorter than A's lease. The holder record of A's generation proves
 * that the disconnect was withheld until B owned the session, and that it then ran.
 *
 * While A is frozen the session asks on its socket on B for an answer the server sends as a unicast of its own: B
 * holds the newest connection and writes it there while it still awaits A, and the socket on A never takes it.
 */
async function proveDelayedClose(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties({ recipientOn: 'A', senderOn: 'C' });
    const { recipient: session, predecessor } = parties;
    const activeGenerationOnPredecessor = await readSessionGeneration({
        trial,
        session,
        readOn: 'B',
        earlierGeneration: null,
        deadlineEpochMs: Date.now() + SESSION_RETIREMENT_BOUND_MS
    });
    await trial.faults.suspend('A');
    const pausedAtEpochMs = Date.now();
    const successor = await trial.openSocket(session, 'B');
    const handoverAtEpochMs = trial.setHandover();
    const readOwnUnicastViolations = await askSessionOwnUnicast({ trial, session, successor, predecessor });
    const activeGenerationBeforeClose = await readSessionGeneration({
        trial,
        session,
        readOn: 'B',
        earlierGeneration: activeGenerationOnPredecessor,
        deadlineEpochMs: handoverAtEpochMs + SESSION_RETIREMENT_BOUND_MS
    });
    const lateDisconnectAfterResumeMs = await runLateDisconnect(trial, parties, activeGenerationOnPredecessor);
    const lateClose = {
        activeGenerationOnPredecessor,
        activeGenerationBeforeClose,
        activeGenerationAfterClose: await trial.readActiveGeneration(session, 'B')
    };
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [predecessor] });
    const activeGenerationAfterBatches = await trial.readActiveGeneration(session, 'B');
    trial.setReadings({ ...lateClose, activeGenerationAfterBatches, pausedAtEpochMs, lateDisconnectAfterResumeMs });
    return [
        ...readOwnUnicastViolations(),
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            retired: [],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered,
            // The later reading is the one judged: what the disconnect changed after it ran still shows in it.
            lateClose: { ...lateClose, activeGenerationAfterClose: activeGenerationAfterBatches }
        })
    ];
}

/**
 * The proof's own close of the socket paused A holds, then A's resume. Answers how long after the resume the
 * disconnect of the socket's generation had run; a disconnect that ran before, or never, judges nothing.
 */
async function runLateDisconnect(
    trial: SessionOwnershipTrial,
    { recipient, predecessor }: SessionOwnershipTrial.Parties,
    generationId: string
): Promise<number> {
    predecessor.close('session-ownership-late-close');
    assert.ok(
        await trial.database.hasHolderRecord(recipient.sessionId, generationId),
        'The disconnect of the socket on A is withheld while B owns the session'
    );
    const resumedAtEpochMs = Date.now();
    await trial.faults.resume('A');
    while (await trial.database.hasHolderRecord(recipient.sessionId, generationId)) {
        assert.ok(
            Date.now() < resumedAtEpochMs + LATE_DISCONNECT_TIMEOUT_MS,
            'The late disconnect of the socket on A runs once A runs again'
        );
        await pauseFor(25);
    }
    const disconnectedAfterResumeMs = Date.now() - resumedAtEpochMs;
    const closed = await waitForOutcome(() => predecessor.closes.length > 0, LATE_DISCONNECT_TIMEOUT_MS);
    assert.ok(closed, 'The late close of the socket on A reaches the proof');
    assert.deepEqual(predecessor.closes[0]?.closedBy, 'proof', 'The proof closed the socket on A before A could');
    return disconnectedAfterResumeMs;
}

/** A session that moves between running processes: nothing is faulted, only the client's sockets move. */
export const SESSION_HANDOVER_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'stale-socket',
        property: 'within the bound the server closes the socket on A the session left for B; messages arrive at ' +
            'most once, never on A after the handover, and a batch sent after it arrives whole on B',
        waitsOutLossBound: false,
        prove: proveStaleSocket
    },
    {
        name: 'simultaneous-reconnect',
        property: 'within the bound one of the sockets on B and C stays open and the server closes the other and ' +
            'the socket on A; messages arrive at most once, never on a socket the session left, and a batch arrives ' +
            'whole on the surviving socket',
        waitsOutLossBound: false,
        prove: proveSimultaneousReconnect
    },
    {
        name: 'delayed-close',
        property: 'the late disconnect of the socket on A leaves the session connected under the generation of its ' +
            'socket on B, which stays open and takes a batch whole, each message once; while A is frozen the ' +
            'server\'s own unicast to the session arrives once on B and never on A',
        waitsOutLossBound: false,
        prove: proveDelayedClose
    }
];
