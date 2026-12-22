import assert from 'node:assert/strict';
import { computeSessionOwnershipViolations } from './compute-session-ownership-violations.mts';
import { readSessionGeneration } from './read-session-generation.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** How long the proof's own late close of a socket has to reach the proof as a close event. */
const LATE_CLOSE_EVENT_TIMEOUT_MS = 5_000;
/**
 * How long the server has to run the disconnect of the socket the proof closed late. A fixed pause: a disconnect
 * that rightly retires nothing changes no snapshot and sends no frame, so nothing black-box shows that it ran.
 */
const LATE_CLOSE_SETTLE_MS = 2_000;

/** The recipient's first socket and the sender's only socket are both on A. */
const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'A', senderOn: 'A' };

/**
 * (a) The recipient connects on B while its socket on A stays open. The handover batch leaves at once and is held
 * only to at-most-once; settled batches leave once the server closed the socket on A, or, as today, once the bound
 * passed without that close, so what the socket on A then still takes is on record. A view that answers the
 * sender with a NACK for a signal it drops while the route is uncertain makes the handover batch a setup failure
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

/**
 * (c) The recipient connects on B, and only then closes its socket on A. Once the route view closes the socket on
 * A at the handover, the proof's close finds it closed and the scenario fails its setup, loudly: a late close then
 * needs a server-side disconnect of A that is withheld until B owns the session.
 */
async function proveDelayedClose(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const { recipient: session, predecessor } = parties;
    const activeGenerationOnPredecessor = await readSessionGeneration({
        trial,
        session,
        readOn: 'A',
        earlierGeneration: null,
        deadlineEpochMs: Date.now() + SESSION_RETIREMENT_BOUND_MS
    });
    const successor = await trial.openSocket(session, 'B');
    const handoverAtEpochMs = trial.setHandover();
    const activeGenerationBeforeClose = await readSessionGeneration({
        trial,
        session,
        readOn: 'A',
        earlierGeneration: activeGenerationOnPredecessor,
        deadlineEpochMs: handoverAtEpochMs + SESSION_RETIREMENT_BOUND_MS
    });
    await closeLate(predecessor);
    const lateClose = {
        activeGenerationOnPredecessor,
        activeGenerationBeforeClose,
        activeGenerationAfterClose: await trial.readActiveGeneration(session, 'A')
    };
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [predecessor] });
    const activeGenerationAfterBatches = await trial.readActiveGeneration(session, 'A');
    trial.setReadings({ ...lateClose, activeGenerationAfterBatches });
    return computeSessionOwnershipViolations({
        handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [],
        successors: [successor.toState()],
        batches: trial.getBatches(),
        recovered,
        // The later reading is the one judged: a disconnect that ran after the settle pause still shows in it.
        lateClose: { ...lateClose, activeGenerationAfterClose: activeGenerationAfterBatches }
    });
}

/** The proof's own close of the earlier socket, and the time the server has to run its disconnect. */
async function closeLate(predecessor: SessionOwnershipProofSocket): Promise<void> {
    predecessor.close('session-ownership-late-close');
    const closed = await waitForOutcome(() => predecessor.closes.length > 0, LATE_CLOSE_EVENT_TIMEOUT_MS);
    assert.ok(closed, 'The late close of the socket on A reaches the proof');
    assert.deepEqual(
        predecessor.closes[0]?.closedBy,
        'proof',
        'The proof, not the server, closes the socket on A late'
    );
    await pauseFor(LATE_CLOSE_SETTLE_MS);
}

/** A session that moves between running processes: nothing is faulted, only the client's sockets move. */
export const SESSION_HANDOVER_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'stale-socket',
        property: 'within the bound the server closes the socket on A the session left for B; signals arrive at ' +
            'most once, never on A after the handover, and a batch sent after it arrives whole on B',
        prove: proveStaleSocket
    },
    {
        name: 'simultaneous-reconnect',
        property: 'within the bound one of the sockets on B and C stays open and the server closes the other and ' +
            'the socket on A; signals arrive at most once, never on a socket the session left, and a batch arrives ' +
            'whole on the surviving socket',
        prove: proveSimultaneousReconnect
    },
    {
        name: 'delayed-close',
        property: 'the late close of the socket on A leaves the session connected under the generation of its ' +
            'socket on B, which stays open and takes a batch whole, each signal once',
        prove: proveDelayedClose
    }
];
