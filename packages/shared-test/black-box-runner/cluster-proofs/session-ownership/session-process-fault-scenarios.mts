import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import {
    computeSessionResumeViolations,
    type SessionResumeObservations
} from './compute-session-resume-violations.mts';
import { readSessionGeneration } from './read-session-generation.mts';
import { computeFrameCountsByTopic, type SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** How long a signal sent while a route is uncertain is given to arrive before the counts are read. */
const UNCERTAIN_DELIVERY_TIMEOUT_MS = 5_000;
/** How long past the loss bound a scenario waits, so the bound has passed on every clock involved. */
const LOSS_BOUND_MARGIN_MS = 2_000;
/** How long a crashed process's socket has to reach the proof as a close event. */
const CRASH_CLOSE_TIMEOUT_MS = 5_000;
/** How long a socket is watched after its process resumed and closed it, for a frame that still follows. */
const RESUME_QUIET_MS = 1_000;

/**
 * The recipient starts on B, the process each scenario faults, and moves to C; the sender is on A, which is never
 * faulted. Every process runs the queue workers, so the faulted one holds the work a production process holds.
 */
const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'B', senderOn: 'A' };

/** A session that left faulted B for C: its socket on C, and when B's lease is provably lost. */
interface SessionMove {
    readonly successor: SessionOwnershipProofSocket;
    readonly handoverAtEpochMs: number;
    readonly lapsedAtEpochMs: number;
}

/**
 * Connects the recipient on C once B is faulted. Until B's lease is provably lost, a correct server may refuse the
 * session on C or hold it back, so the connect is made again until then; only a session still not on C once the
 * loss bound has passed is a setup failure.
 */
async function moveSession(
    trial: SessionOwnershipTrial,
    parties: SessionOwnershipTrial.Parties,
    faultedAtEpochMs: number
): Promise<SessionMove> {
    const lapsedAtEpochMs = faultedAtEpochMs + trial.holderLossBoundMs + LOSS_BOUND_MARGIN_MS;
    const successor = await trial.openSocketBy(parties.recipient, 'C', lapsedAtEpochMs + SESSION_RETIREMENT_BOUND_MS);
    return { successor, handoverAtEpochMs: trial.setHandover(), lapsedAtEpochMs };
}

/** A batch sent while B's lease may still stand: held only to at-most-once. */
function toUncertainBatchPlan(
    recipientSockets: readonly SessionOwnershipProofSocket[],
    awaited: SessionOwnershipProofSocket
): SessionOwnershipTrial.BatchPlan {
    return {
        phase: 'handover',
        recipientSockets,
        isSettled: (batch) => batch.isWholeOn(awaited),
        timeoutMs: UNCERTAIN_DELIVERY_TIMEOUT_MS,
        // A process that cannot reach the database may refuse its own sender.
        senderRefusal: 'allowed'
    };
}

/**
 * (e) B is paused (SIGSTOP) holding the recipient's socket, and the recipient connects on C: that connect commits
 * the client-state snapshot and event of the session's new generation, durable frames addressed to the session,
 * while B is frozen. A batch sent at once is held only to at-most-once. Once the loss bound has passed since the
 * pause, settled batches must arrive whole on C. Then B resumes: it is fenced, so the socket it still holds takes
 * no frame at all from then on, least of all one of the new generation, and B closes it within the bound.
 */
async function provePausePastExpiry(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const { recipient: session, predecessor } = parties;
    const earlierGeneration = await readSessionGeneration({
        trial,
        session,
        readOn: 'B',
        earlierGeneration: null,
        deadlineEpochMs: Date.now() + SESSION_RETIREMENT_BOUND_MS
    });
    await trial.faults.suspend('B');
    const pausedAtEpochMs = Date.now();
    const move = await moveSession(trial, parties, pausedAtEpochMs);
    const successorGeneration = await readSessionGeneration({
        trial,
        session,
        readOn: 'C',
        earlierGeneration,
        deadlineEpochMs: move.lapsedAtEpochMs + SESSION_RETIREMENT_BOUND_MS
    });
    await trial.sendBatch(parties, toUncertainBatchPlan([predecessor, move.successor], move.successor));
    await pauseFor(move.lapsedAtEpochMs - Date.now());
    const recipients = { survivors: [move.successor], retired: [predecessor] };
    const recovered = await trial.sendUntilWhole(parties, recipients);
    const resume = await readResume(trial, predecessor, successorGeneration);
    trial.setReadings({ pausedAtEpochMs });
    return [
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs: move.handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            // A paused process closes nothing: its socket is owed a close from the resume, judged with the resume.
            retired: [],
            successors: [move.successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        }),
        ...computeSessionResumeViolations(resume)
    ];
}

/** Resumes B and reads what the socket it held took from then on, until B closed it or the bound passed. */
async function readResume(
    trial: SessionOwnershipTrial,
    predecessor: SessionOwnershipProofSocket,
    successorGeneration: string
): Promise<SessionResumeObservations> {
    const resumedAtEpochMs = Date.now();
    await trial.faults.resume('B');
    await waitForOutcome(() => !predecessor.open, SESSION_RETIREMENT_BOUND_MS);
    await pauseFor(RESUME_QUIET_MS);
    const frames = predecessor.getFramesSince(resumedAtEpochMs);
    const naming = frames.filter((frame) => JSON.stringify(frame).includes(successorGeneration));
    const close = predecessor.closes[0];
    trial.setReadings({
        resumedAtEpochMs,
        framesAfterResume: frames.length,
        framesAfterResumeByTopic: computeFrameCountsByTopic(frames),
        successorGenerationFramesAfterResume: naming.length,
        lastFrameAfterResumeMs: frames.length === 0 ? null : predecessor.lastFrameAtEpochMs! - resumedAtEpochMs,
        closedAfterResumeMs: close === undefined ? null : close.closedAtEpochMs - resumedAtEpochMs
    });
    return {
        socket: predecessor.toState(),
        deadline: { event: 'resume', sinceEpochMs: resumedAtEpochMs, boundMs: SESSION_RETIREMENT_BOUND_MS },
        framesAfterResume: frames.length,
        successorGenerationFramesAfterResume: naming.length
    };
}

/**
 * (f) B crashes holding the recipient's socket, which the client sees close, and the recipient connects on C.
 * Settled batches must arrive whole on C, each signal once: from the sender on A while B is down and after B
 * started again, and from a sender that connects on B once it is back.
 */
async function proveRestart(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    await trial.faults.crash('B');
    const crashedAtEpochMs = Date.now();
    const closed = await waitForOutcome(() => !parties.predecessor.open, CRASH_CLOSE_TIMEOUT_MS);
    assert.ok(closed, 'The crash of B closes the socket it held');
    const move = await moveSession(trial, parties, crashedAtEpochMs);
    const recipients = { survivors: [move.successor], retired: [parties.predecessor] };
    const recoveredWhileDown = await trial.sendUntilWhole(parties, recipients);
    await trial.faults.restart('B');
    trial.setReadings({ crashedAtEpochMs, restartedAtEpochMs: Date.now() });
    const recoveredAfterRestart = await trial.sendUntilWhole(parties, recipients);
    const senderSession = await trial.login('bob', 'sender on restarted B');
    const restarted = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    const recoveredFromRestarted = await trial.sendUntilWhole(restarted, recipients);
    return computeSessionOwnershipViolations({
        handoverAtEpochMs: move.handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState()],
        successors: [move.successor.toState()],
        batches: trial.getBatches(),
        recovered: recoveredWhileDown && recoveredAfterRestart && recoveredFromRestarted,
        lateClose: null
    });
}

/**
 * (g) B is partitioned from the database, and stays so, holding the recipient's socket. The partition is the
 * proof's relay refusing B: B's reads throw. A silent partition, where reads hang, is not covered.
 *
 * At once a second sender on B itself sends to the recipient's socket on B, which no signal may reach twice.
 * Today one can: the relay sends to the local socket, then awaits the currentness read, a read that throws
 * rethrows, and the inbound lane hands the failed copy to the relay again. Then the recipient connects on C and
 * the sender on A sends, held only to at-most-once. Once the loss bound has passed since the cut, B is past its
 * own deadline to fail closed, so it has closed the socket, and settled batches from A arrive whole on C.
 */
async function provePartition(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    const senderSession = await trial.login('bob', 'sender on B');
    const local = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    const cutAtEpochMs = trial.faults.cutDatabaseRelay();
    await sendOnCutOffProcess(trial, local);
    const move = await moveSession(trial, parties, cutAtEpochMs);
    await trial.sendBatch(parties, toUncertainBatchPlan([parties.predecessor, move.successor], move.successor));
    await pauseFor(move.lapsedAtEpochMs - Date.now());
    const recipients = { survivors: [move.successor], retired: [parties.predecessor] };
    const recovered = await trial.sendUntilWhole(parties, recipients);
    const predecessor = parties.predecessor.toState();
    const close = predecessor.closes[0];
    trial.setReadings({
        cutAtEpochMs,
        closedAfterCutMs: close === undefined ? null : close.closedAtEpochMs - cutAtEpochMs
    });
    return [
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs: move.handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            // A partitioned process cannot learn of the handover: its socket is owed a close by its own deadline.
            retired: [],
            successors: [move.successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        }),
        ...computeRetirementViolations(predecessor, {
            event: 'partition',
            sinceEpochMs: cutAtEpochMs,
            boundMs: trial.holderLossBoundMs + LOSS_BOUND_MARGIN_MS
        })
    ];
}

/**
 * The batch from the sender on B to the recipient's socket on B, the instant B is cut off. With either socket
 * already closed there is nothing to send to or from: that part is recorded as not exercised.
 */
async function sendOnCutOffProcess(trial: SessionOwnershipTrial, local: SessionOwnershipTrial.Parties): Promise<void> {
    const senderOpenAtLocalSend = local.sender.open;
    const recipientOpenAtLocalSend = local.predecessor.open;
    trial.setReadings({ senderOpenAtLocalSend, recipientOpenAtLocalSend });
    if (!senderOpenAtLocalSend || !recipientOpenAtLocalSend) {
        trial.setNotExercised('at most once from a sender on the cut-off process: B had already closed a socket');
        return;
    }
    const batch = await trial.sendBatch(local, toUncertainBatchPlan([local.predecessor], local.predecessor));
    const [delivery] = batch.deliveries;
    trial.setReadings({
        localSignalFrames: delivery?.signalFrames ?? 0,
        localDistinctSignals: delivery?.distinctSignals ?? 0,
        localSignalsRefused: batch.signalsRefused
    });
}

/** A session whose process is paused, crashed or partitioned while it holds the session's socket. */
export const SESSION_PROCESS_FAULT_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'pause-past-expiry',
        property: 'a session moves from paused B to C: signals arrive at most once; once the loss bound has ' +
            'passed a batch arrives whole on C; and after B resumes, the socket B held takes no frame and B ' +
            'closes it within the bound',
        prove: provePausePastExpiry
    },
    {
        name: 'restart',
        property: 'a session moves from crashed B to C: its socket on C is its one open socket, and batches sent ' +
            'while B is down, after B restarted and from a sender on restarted B arrive whole on C, each signal once',
        prove: proveRestart
    },
    {
        name: 'partition',
        property: 'a session moves from B, partitioned from the database, to C: no socket takes a signal twice, ' +
            'the one on cut-off B included; once the loss bound has passed B has closed the socket it held, and ' +
            'a batch arrives whole on C',
        prove: provePartition
    }
];
