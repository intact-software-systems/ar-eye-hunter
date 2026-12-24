import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import { readOwnClientStateSends, type OwnClientStateSend } from './read-own-client-state-sends.mts';
import {
    computeFrameCountsByTopic,
    resolveClientStateFramesNaming,
    type SessionOwnershipProofSocket
} from './session-ownership-proof-socket.mts';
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

/**
 * The moved session renames its principal through B while B still holds its older socket, this many times in quick
 * succession a round. Any of the three processes takes a stored row from the queue, and a row stored within about
 * 3.2 s of the session's last dispatch waited and then went to A or C in every run read, B hearing no notice. A
 * round starts after that time, and B took 2 to 10 of the 12 rows of the first round in each of seven runs.
 */
const UNTOLD_RENAMES_A_ROUND = 6;
/** A second round follows when B's log shows no row it sent itself; a third would not reach C before B's close. */
const UNTOLD_RENAME_ROUNDS_AT_MOST = 2;
const UNTOLD_ROUND_PAUSE_MS = 3_500;
/** Begins each of those display names, which the snapshot of a rename carries to the socket that takes it. */
const UNTOLD_RENAME_MARKER = 'untold-rename-';
/** How long a round's snapshots have to reach the socket on C: the later ones wait out the first one's 3.2 s. */
const RENAME_DELIVERY_TIMEOUT_MS = 6_000;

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
 * holds is the session's older one. The session renames its principal through B meanwhile. Those client-state rows name
 * the connection on C, and whichever process takes one from the queue sends it: B hears no notice, so only the rows B
 * takes itself can reach the socket it holds, and of those it must write none to it (D1154). How many B took is read
 * from B's log, and a second round of renames follows when it took none of the first. A run in which it took none before it closed the socket, or
 * in which a rename did not reach C while B held the socket, judged nothing and is a setup failure.
 */
async function proveLostNotices(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    await trial.settleConnectFrames(parties.predecessor);
    trial.faults.loseNotices();
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const renames = await writeRenamesUntilHolderSends(trial, { ...parties, successor, handoverAtEpochMs });
    await waitForOutcome(() => parties.predecessor.closedByServer, UNTOLD_RETIREMENT_BOUND_MS);
    setUntoldCloseReadings(trial, parties.predecessor, handoverAtEpochMs);
    const staleViolations = await readStaleClientStateViolations(trial, {
        predecessor: parties.predecessor,
        successor,
        handoverAtEpochMs,
        renames
    });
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

interface UntoldSocketObservations {
    readonly predecessor: SessionOwnershipProofSocket;
    readonly successor: SessionOwnershipProofSocket;
    readonly handoverAtEpochMs: number;
    /** The display names of the renames whose snapshot reached C's socket while B's was still open. */
    readonly renames: readonly string[];
}

interface UntoldRenameInput extends SessionOwnershipTrial.Parties {
    readonly successor: SessionOwnershipProofSocket;
    readonly handoverAtEpochMs: number;
}

/**
 * Renames the recipient's principal through B in rounds, each awaited on C's socket, until B's log shows a
 * client-state row B sent itself since the handover. A round B's close overtook is not among those answered.
 */
async function writeRenamesUntilHolderSends(
    trial: SessionOwnershipTrial,
    input: UntoldRenameInput
): Promise<readonly string[]> {
    const renames: string[] = [];
    for (let round = 1; round <= UNTOLD_RENAME_ROUNDS_AT_MOST && input.predecessor.open; round += 1) {
        const names = Array.from(
            { length: UNTOLD_RENAMES_A_ROUND },
            (_name, index) => `${UNTOLD_RENAME_MARKER}${round}-${index + 1}`
        );
        for (const name of names) {
            await trial.writePrincipalDisplayName(input.recipient, 'B', name);
        }
        await waitForOutcome(
            () =>
                names.every((name) =>
                    resolveClientStateFramesNaming(input.successor.getFramesSince(0), [name]).length > 0
                ),
            RENAME_DELIVERY_TIMEOUT_MS
        );
        if (!input.predecessor.open) {
            break;
        }
        renames.push(...names);
        if ((await readHolderSends(trial, input.handoverAtEpochMs, Date.now())).length > 0) {
            break;
        }
        await pauseFor(UNTOLD_ROUND_PAUSE_MS);
    }
    return renames;
}

/** The client-state rows B dispatched itself in a time, by its log: B's own since the scenario started it. */
async function readHolderSends(
    trial: SessionOwnershipTrial,
    sinceEpochMs: number,
    beforeEpochMs: number
): Promise<readonly OwnClientStateSend[]> {
    return (await readOwnClientStateSends(trial.faults.getLogPath('B'))).filter((send) =>
        send.atEpochMs >= sinceEpochMs && send.atEpochMs < beforeEpochMs
    );
}

/**
 * The client-state frames the socket B held took after the session had its connection on C. The socket had the frames
 * of its own connect before, and every client-state row stored for the session since names the connection on C, so
 * each such frame is one it must not take. Two controls keep a silent socket from passing for a refusal. Enough
 * renames were made, and a frame of each reached C's socket before B's close, so the rows were stored and sent while
 * B held the socket. And B's log times at least one client-state row B dispatched itself after the handover and
 * before the close; the session's are the only client-state rows written then.
 */
async function readStaleClientStateViolations(
    trial: SessionOwnershipTrial,
    observed: UntoldSocketObservations
): Promise<readonly string[]> {
    const { predecessor, successor, handoverAtEpochMs, renames } = observed;
    const closedAtEpochMs = predecessor.closes[0]?.closedAtEpochMs;
    assert.ok(closedAtEpochMs !== undefined, 'B closed the socket it held, so the time it held it is known');
    const stale = predecessor.getFramesSince(handoverAtEpochMs).filter((frame) =>
        frame.route.topicId.startsWith('client-state.')
    );
    const afterClose = new Set(successor.getFramesSince(closedAtEpochMs));
    const whileHeld = successor.getFramesSince(handoverAtEpochMs).filter((frame) => !afterClose.has(frame));
    const renamesWhileHeld = renames.filter((name) => resolveClientStateFramesNaming(whileHeld, [name]).length > 0);
    const sentByHolder = await readHolderSends(trial, handoverAtEpochMs, closedAtEpochMs);
    trial.setReadings({
        staleClientStateFrames: stale.length,
        staleClientStateFramesByTopic: computeFrameCountsByTopic(stale),
        renames: renames.length,
        successorRenamesWhileHeld: renamesWhileHeld.length,
        clientStateRowsSentByHolder: sentByHolder.length,
        clientStateRowsHolderSentLive: sentByHolder.filter((send) => send.deliveryStatus === 'sent-live').length
    });
    assert.ok(
        renames.length >= UNTOLD_RENAMES_A_ROUND,
        `B held the older socket through a round of ${UNTOLD_RENAMES_A_ROUND} renames: through ${renames.length}`
    );
    assert.deepEqual(
        renamesWhileHeld,
        renames,
        'C\'s socket took a client-state frame of every rename while B held the older socket'
    );
    assert.ok(
        sentByHolder.length > 0,
        'B itself dispatched a client-state row of the session while it held the socket'
    );
    return stale.length === 0 ? [] : [
        `the socket B held took ${stale.length} client-state frames after the session connected on C ` +
        `(${JSON.stringify(computeFrameCountsByTopic(stale))}), of ${sentByHolder.length} rows B dispatched ` +
        'itself; expected none'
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
