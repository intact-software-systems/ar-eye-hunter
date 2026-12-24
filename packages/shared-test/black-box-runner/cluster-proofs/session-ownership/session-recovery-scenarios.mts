import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/**
 * How long a socket the session left may stay open when nobody tells its process: the process compares its sockets
 * with the database every 15 s, and the rest is for the read, the close and a loaded machine.
 */
const UNTOLD_RETIREMENT_BOUND_MS = 20_000;
/**
 * How long a session's route may stay uncertain once its old socket closed without an answer: the new process looks
 * for the old connection's record at most 5 s apart, and the rest is for that connection's disconnect to commit.
 */
const ROUTE_RECOVERY_BOUND_MS = 10_000;
/** Longer than the 16 s two repeats of one claim are at most apart: a claim still unanswered is heard within it. */
const CLAIM_SILENCE_MS = 18_000;

/** The sender is on A; B, behind the database relay, holds the recipient's socket, and C takes the session over. */
/** How long one batch from the process that has not heard waits for B to close the old socket before the next leaves. */
const UNHEARD_BATCH_INTERVAL_MS = 1_000;

const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'B', senderOn: 'A' };

/**
 * The session's new process repeats its claim while it awaits the old one, so its route is uncertain at every claim
 * heard. Watches long enough past the bound for a claim that is still unanswered to be heard again.
 */
async function readRouteRecoveryViolations(
    trial: SessionOwnershipTrial,
    { recipient, predecessor }: SessionOwnershipTrial.Parties,
    handoverAtEpochMs: number
): Promise<readonly string[]> {
    const closedAtEpochMs = predecessor.closes[0]?.closedAtEpochMs ?? Date.now();
    await pauseFor(closedAtEpochMs + ROUTE_RECOVERY_BOUND_MS + CLAIM_SILENCE_MS - Date.now());
    const claims = trial.claims.getClaimTimesEpochMs(recipient.sessionId);
    const lastClaim = claims.at(-1);
    trial.setReadings({
        claims: claims.length,
        lastClaimAfterHandoverMs: lastClaim === undefined ? null : lastClaim - handoverAtEpochMs,
        oldSocketClosedAfterHandoverMs: closedAtEpochMs - handoverAtEpochMs
    });
    assert.ok(lastClaim !== undefined, 'The new process claims the session from the process of its old connection');
    return lastClaim <= closedAtEpochMs + ROUTE_RECOVERY_BOUND_MS ? [] : [
        `the session's new process still claimed it ${lastClaim - closedAtEpochMs} ms after the old socket closed; ` +
        `expected its route certain within ${ROUTE_RECOVERY_BOUND_MS} ms`
    ];
}

/**
 * (i) B answers no claim any more and is then asked to stop in order (SIGTERM) while it holds the recipient's old
 * socket: the claim of C came as B stopped listening, or the release of B was lost. The loss of B's notices makes
 * that moment certain. C must find out by itself that B holds no older connection, long before the lease of B lapses.
 */
async function provePlannedRestart(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    trial.faults.loseNotices();
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    await trial.faults.stopInOrder('B');
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [parties.predecessor] });
    return [
        ...await readRouteRecoveryViolations(trial, parties, handoverAtEpochMs),
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            retired: [parties.predecessor.toState()],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        })
    ];
}

/**
 * (j) Every notice to B is lost while its queries and its lease renewals go on, and the recipient connects on C: the
 * claim of C and its repeats never reach B. B must find the newer connection in the database and close its socket, and
 * C, which B never answers, must find that B's record of the old connection is gone.
 *
 * A second sender is on B itself. Until B finds the newer connection it holds the session's connection by its own
 * view, so what that sender sends reaches the old socket alone: the stated limit of D1254, which lasts no longer
 * than B takes to close that socket. Those batches are held to at-most-once; once B closed the socket, a batch from
 * the sender on B arrives whole on C. That sender's batches go from B's own socket to B's own relay: nothing in the
 * window needs A or C to run.
 */
async function proveLostNotices(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    const senderSession = await trial.login('bob', 'sender on B');
    const local = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    // The client-state rows of the sender's own connect are sent before B stops hearing, so none is sent in the window.
    await trial.settleConnectFrames(local.sender);
    trial.faults.loseNotices();
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    await sendWhileUnheard(trial, {
        local,
        successor,
        deadlineEpochMs: handoverAtEpochMs + UNTOLD_RETIREMENT_BOUND_MS
    });
    setUntoldCloseReadings(trial, parties.predecessor, handoverAtEpochMs);
    const recipients = { survivors: [successor], retired: [parties.predecessor] };
    const recovered = await trial.sendUntilWhole(parties, recipients);
    const recoveredFromUnheardProcess = await trial.sendUntilWhole(local, recipients);
    return [
        ...await readRouteRecoveryViolations(trial, parties, handoverAtEpochMs),
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: UNTOLD_RETIREMENT_BOUND_MS,
            retired: [parties.predecessor.toState()],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered: recovered && recoveredFromUnheardProcess,
            lateClose: null
        })
    ];
}

interface SendWhileUnheardInput {
    /** The recipient with the sender connected to the process that has not heard. */
    readonly local: SessionOwnershipTrial.Parties;
    readonly successor: SessionOwnershipProofSocket;
    readonly deadlineEpochMs: number;
}

/**
 * Batches from the sender on B, one after another, until B closed the session's old socket or the bound passed.
 * Where each signal arrived is a reading; the first batch finding the socket already closed exercises nothing.
 */
async function sendWhileUnheard(trial: SessionOwnershipTrial, input: SendWhileUnheardInput): Promise<void> {
    const { local, successor, deadlineEpochMs } = input;
    const { predecessor } = local;
    const totals = { unheardSignalsSent: 0, unheardSignalsOnPredecessor: 0, unheardSignalsOnSuccessor: 0 };
    while (!predecessor.closedByServer && Date.now() < deadlineEpochMs) {
        const batch = await trial.sendBatch(local, {
            phase: 'handover',
            recipientSockets: [predecessor, successor],
            isSettled: () => predecessor.closedByServer,
            timeoutMs: UNHEARD_BATCH_INTERVAL_MS,
            senderRefusal: 'fails-setup'
        });
        totals.unheardSignalsSent += batch.signalsSent;
        totals.unheardSignalsOnPredecessor += batch.deliveries[0]?.distinctSignals ?? 0;
        totals.unheardSignalsOnSuccessor += batch.deliveries[1]?.distinctSignals ?? 0;
    }
    trial.setReadings(totals);
    if (totals.unheardSignalsOnPredecessor === 0) {
        trial.addNotExercised(
            'a sender on the process that has not heard: B closed the old socket before a signal reached it'
        );
    }
}

/**
 * (k) As (j), but C is killed before its claim reached B, and only then does B hear notices again: nobody knows any
 * more that B's socket was to be claimed. The restarted C is a new process that claims nothing for the old one.
 */
async function proveUnclaimedStaleSocket(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const { recipient, predecessor } = await trial.connectParties(PLACEMENT);
    trial.faults.loseNotices();
    await trial.openSocket(recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    await trial.faults.crash('C');
    trial.faults.restoreNotices();
    await waitForOutcome(() => predecessor.closedByServer, UNTOLD_RETIREMENT_BOUND_MS);
    setUntoldCloseReadings(trial, predecessor, handoverAtEpochMs);
    return computeRetirementViolations(predecessor.toState(), {
        event: 'handover',
        sinceEpochMs: handoverAtEpochMs,
        boundMs: UNTOLD_RETIREMENT_BOUND_MS
    });
}

/**
 * (l) Every notice to B is held back while the recipient moves from B to C and back to B. Then B gets them in their
 * order, C's claim first: it names an older connection than the one B holds by now, which must stay open.
 */
async function proveLateNotices(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    trial.faults.holdNotices();
    const overtaken = await trial.openSocket(parties.recipient, 'C');
    const successor = await trial.openSocket(parties.recipient, 'B');
    const handoverAtEpochMs = trial.setHandover();
    await waitForOutcome(
        () => overtaken.closedByServer && parties.predecessor.closedByServer,
        SESSION_RETIREMENT_BOUND_MS
    );
    trial.faults.restoreNotices();
    const recovered = await trial.sendUntilWhole(parties, {
        survivors: [successor],
        retired: [parties.predecessor, overtaken]
    });
    return computeSessionOwnershipViolations({
        handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState(), overtaken.toState()],
        successors: [successor.toState()],
        batches: trial.getBatches(),
        recovered,
        lateClose: null
    });
}

function setUntoldCloseReadings(
    trial: SessionOwnershipTrial,
    predecessor: SessionOwnershipProofSocket,
    handoverAtEpochMs: number
): void {
    const close = predecessor.closes[0];
    trial.setReadings({
        closedAfterHandoverMs: close === undefined ? null : close.closedAtEpochMs - handoverAtEpochMs,
        closeReason: close === undefined ? null : `${close.code} ${close.reason}`
    });
}

/** A session whose old socket's process is not told, or cannot answer: what ends each without a notice. */
export const SESSION_RECOVERY_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'planned-restart',
        property:
            'a session moves to C from B, which answers no claim and stops in order: its socket on C is its one ' +
            'open socket, and C awaits B no longer than the recovery bound, long before the lease of B lapses',
        waitsOutLossBound: false,
        prove: provePlannedRestart
    },
    {
        name: 'lost-notices',
        property:
            'a session moves to C from B, to which every notice is lost: B closes the socket it held within the ' +
            'reconciliation bound, and C then awaits B no longer than the recovery bound; what a sender on B ' +
            'sends until then arrives at most once, and after it a batch from that sender arrives whole on C',
        waitsOutLossBound: false,
        prove: proveLostNotices
    },
    {
        name: 'unclaimed-stale-socket',
        property: 'a session moves from B to C, which is killed before B heard of it: B closes the socket it held ' +
            'within the reconciliation bound though no process claims the session',
        waitsOutLossBound: false,
        prove: proveUnclaimedStaleSocket
    },
    {
        name: 'late-notices',
        property: 'a session moves from B to C and back to B, which then hears the claim of C: the claim closes ' +
            'nothing, and batches arrive whole on the last socket',
        waitsOutLossBound: false,
        prove: proveLateNotices
    }
];
