import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import { readSessionGeneration } from './read-session-generation.mts';
import { computeFrameCountsByTopic, type SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { toClientStateFramesOfGeneration } from './to-client-state-frames-of-generation.mts';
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

/** How many times the moved session renames its principal through B while B still holds its older socket. */
const UNTOLD_RENAMES = 6;

/** The sender is on A; B, behind the database relay, holds the recipient's socket, and C takes the session over. */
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
 * C, which B never answers, must find that B's record of the old connection is gone. Until B closes it, the socket B
 * holds is the session's older one. The session renames its principal through B meanwhile: B stores those client-state
 * rows and its own queue workers send them, and they name the connection on C, so B must write none of them to the
 * socket it holds (D1154).
 */
async function proveLostNotices(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    const earlierGeneration = await readSessionGeneration({
        trial,
        session: parties.recipient,
        readOn: 'B',
        earlierGeneration: null,
        deadlineEpochMs: Date.now() + SESSION_RETIREMENT_BOUND_MS
    });
    trial.faults.loseNotices();
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const successorGeneration = await readSessionGeneration({
        trial,
        session: parties.recipient,
        readOn: 'C',
        earlierGeneration,
        deadlineEpochMs: handoverAtEpochMs + SESSION_RETIREMENT_BOUND_MS
    });
    for (let rename = 1; rename <= UNTOLD_RENAMES; rename += 1) {
        await trial.writePrincipalDisplayName(parties.recipient, 'B', `untold-${rename}`);
    }
    assert.ok(parties.predecessor.open, 'The socket B holds is still open after the renames, so it could take them');
    await waitForOutcome(() => parties.predecessor.closedByServer, UNTOLD_RETIREMENT_BOUND_MS);
    setUntoldCloseReadings(trial, parties.predecessor, handoverAtEpochMs);
    const staleViolations = readStaleClientStateViolations(trial, parties.predecessor, successor, successorGeneration);
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [parties.predecessor] });
    return [
        ...staleViolations,
        ...await readRouteRecoveryViolations(trial, parties, handoverAtEpochMs),
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: UNTOLD_RETIREMENT_BOUND_MS,
            retired: [parties.predecessor.toState()],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        })
    ];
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

/**
 * What the socket B held took of the connection on C while it stayed open untold. The frames C's socket took of its
 * own connection are the positive control: without them a silent older socket would show nothing.
 */
function readStaleClientStateViolations(
    trial: SessionOwnershipTrial,
    predecessor: SessionOwnershipProofSocket,
    successor: SessionOwnershipProofSocket,
    successorGeneration: string
): readonly string[] {
    const stale = toClientStateFramesOfGeneration(predecessor.getFramesSince(0), successorGeneration);
    const current = toClientStateFramesOfGeneration(successor.getFramesSince(0), successorGeneration);
    trial.setReadings({
        staleClientStateFrames: stale.length,
        staleClientStateFramesByTopic: computeFrameCountsByTopic(stale),
        successorClientStateFrames: current.length
    });
    assert.ok(current.length > 0, 'Client-state frames of the connection on C were committed and reached its socket');
    return stale.length === 0 ? [] : [
        `the socket B held took ${stale.length} client-state frames of the session's connection on C ` +
        `(${JSON.stringify(computeFrameCountsByTopic(stale))}); expected none`
    ];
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
            'reconciliation bound and writes it no client-state frame of the connection on C meanwhile, and C then ' +
            'awaits B no longer than the recovery bound',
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
