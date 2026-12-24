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
/** What a socket receives for its own connect. */
const CONNECT_FRAME_TOPICS = ['client-state.snapshot', 'client-state.event'];
const CONNECT_FRAMES_TIMEOUT_MS = 10_000;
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
 *
 * Before 6979daa (#1225) this was red: resumed B wrote 7 frames to the socket, the settled batch's 5 signals and
 * the new generation's snapshot and event, the last 61 to 65 ms after the resume, and closed it at 101 to 116 ms.
 * Since then B closes the socket first: no frame, closed within 25 ms.
 *
 * The pause waits for the frames of the socket's own connect. One that B was writing as it froze can still go out
 * between the resume and the fence, a stated limit of `docs/rallar-alm-limits.md`; it is not what is judged here.
 *
 * A second sender is on B itself, and sends to the session just before the resume: its batch waits in B's socket
 * buffer and is the first thing resumed B could read. The fence closes the sender's socket before B reads it, so no
 * signal of it reaches any socket of the session, and the sender loses what it sent. That is the fence at work
 * (#1225): the unicast rule's own refusal on a lapsed lease is behind it and is reached by no cluster run.
 */
async function provePausePastExpiry(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const { recipient: session, predecessor } = parties;
    const senderSession = await trial.login('bob', 'sender on B');
    const local = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    const earlierGeneration = await readSessionGeneration({
        trial,
        session,
        readOn: 'B',
        earlierGeneration: null,
        deadlineEpochMs: Date.now() + SESSION_RETIREMENT_BOUND_MS
    });
    await assertConnectFramesArrived(predecessor);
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
    const recovered = await trial.sendUntilWhole(parties, { survivors: [move.successor], retired: [predecessor] });
    assertDurableFramesCommitted(move.successor, successorGeneration);
    const unreadBatchIndex = trial.getBatches().length;
    await trial.sendBatch(local, {
        phase: 'handover',
        recipientSockets: [predecessor, move.successor],
        isSettled: () => false,
        timeoutMs: 0,
        senderRefusal: 'allowed'
    });
    const resume = await resumePausedProcess(trial, predecessor, successorGeneration);
    trial.setReadings({ pausedAtEpochMs });
    return [
        ...computeLapsedSenderViolations(trial, local.sender, {
            unreadBatchIndex,
            resumedAtEpochMs: resume.deadline.sinceEpochMs
        }),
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

/**
 * What resumed B did with the batch its own sender sent while it was frozen: it may write no signal of it to the
 * socket it held, relay none to C, and must close the sender's socket within the bound of the resume.
 */
function computeLapsedSenderViolations(
    trial: SessionOwnershipTrial,
    sender: SessionOwnershipProofSocket,
    { unreadBatchIndex, resumedAtEpochMs }: { readonly unreadBatchIndex: number; readonly resumedAtEpochMs: number; }
): readonly string[] {
    const batch = trial.getBatches()[unreadBatchIndex]!;
    const state = sender.toState();
    const close = state.closes[0];
    trial.setReadings({
        lapsedSenderSignalFrames: batch.deliveries.reduce((sum, delivery) => sum + delivery.signalFrames, 0),
        lapsedSenderClose: close === undefined ? 'open' : `${close.code} ${close.reason}`,
        lapsedSenderClosedAfterResumeMs: close === undefined ? null : close.closedAtEpochMs - resumedAtEpochMs
    });
    return [
        ...batch.deliveries
            .filter((delivery) => delivery.signalFrames > 0)
            .map((delivery) =>
                `the socket on ${delivery.process} received ${delivery.signalFrames} frames of the batch a sender on ` +
                'paused B sent before the resume; expected none, B\'s lease having lapsed'
            ),
        ...computeRetirementViolations(state, {
            event: 'resume',
            sinceEpochMs: resumedAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS
        })
    ];
}

async function assertConnectFramesArrived(socket: SessionOwnershipProofSocket): Promise<void> {
    const arrived = await waitForOutcome(
        () => CONNECT_FRAME_TOPICS.every((topicId) => socket.getFramePositions(topicId).length > 0),
        CONNECT_FRAMES_TIMEOUT_MS
    );
    assert.ok(arrived, 'The socket on B received the snapshot and event of its own connect before the pause');
}

/**
 * The positive control of the pause: while B was frozen, durable frames addressed to the session were committed,
 * shown by the snapshot or event of the new generation the socket on C received. Without them a silent socket on
 * resumed B would show nothing.
 */
function assertDurableFramesCommitted(successor: SessionOwnershipProofSocket, successorGeneration: string): void {
    const committed = successor.getFramesSince(0).filter((frame) =>
        frame.route.topicId.startsWith('client-state.') && JSON.stringify(frame).includes(successorGeneration)
    );
    assert.ok(committed.length > 0, 'Client-state frames of the new generation were committed while B was paused');
}

/**
 * Resumes B and answers what the socket it held took from then on, until B closed it or the bound passed. A
 * socket that was not open at the resume could take nothing, which would prove nothing: a setup failure.
 */
async function resumePausedProcess(
    trial: SessionOwnershipTrial,
    predecessor: SessionOwnershipProofSocket,
    successorGeneration: string
): Promise<SessionResumeObservations> {
    assert.ok(predecessor.open, 'The socket paused B holds is open when B resumes');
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
 * (f) B crashes holding the recipient's socket, which the client sees close, the recipient connects on C, and B
 * is started again at once, where a second sender connects. A killed process acknowledges no handover, and the
 * plan lets a session move only on that acknowledgement or on safe expiry: a restart of B is a new process that
 * proves nothing about the lease of the old one. So until the loss bound has passed since the crash, batches from
 * the sender on A and from the sender on restarted B are held only to at-most-once; once it has passed, settled
 * batches from both must arrive whole on C, each signal once.
 */
async function proveRestart(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    await trial.faults.crash('B');
    const crashedAtEpochMs = Date.now();
    const closed = await waitForOutcome(() => !parties.predecessor.open, CRASH_CLOSE_TIMEOUT_MS);
    assert.ok(closed, 'The crash of B closes the socket it held');
    const move = await moveSession(trial, parties, crashedAtEpochMs);
    const uncertain = toUncertainBatchPlan([parties.predecessor, move.successor], move.successor);
    await trial.sendBatch(parties, uncertain);
    await trial.faults.restart('B');
    trial.setReadings({ crashedAtEpochMs, restartedAtEpochMs: Date.now() });
    const senderSession = await trial.login('bob', 'sender on restarted B');
    const restarted = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    await trial.sendBatch(restarted, uncertain);
    await pauseFor(move.lapsedAtEpochMs - Date.now());
    const recipients = { survivors: [move.successor], retired: [parties.predecessor] };
    const recoveredFromRunning = await trial.sendUntilWhole(parties, recipients);
    const recoveredFromRestarted = await trial.sendUntilWhole(restarted, recipients);
    return computeSessionOwnershipViolations({
        handoverAtEpochMs: move.handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState()],
        successors: [move.successor.toState()],
        batches: trial.getBatches(),
        recovered: recoveredFromRunning && recoveredFromRestarted,
        lateClose: null
    });
}

/**
 * (g) B is partitioned from the database, and stays so, holding the recipient's socket. The partition is the
 * proof's relay refusing B: B's reads throw. A silent partition, where reads hang, is not covered.
 *
 * At once a second sender on B itself sends to the recipient's socket on B, which no signal may reach twice.
 * Before 470e525 (#1236, D1142) one did: the relay sent to the local socket, then awaited the currentness read, a
 * read that threw rethrew, and the inbound lane handed the failed copy to the relay again, so the socket took 34
 * to 45 frames for 5 signals. Since then it takes each signal once. Then the recipient connects on C and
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
        trial.addNotExercised('at most once from a sender on the cut-off process: B had already closed a socket');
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
            'closes it within the bound, and what a sender on B sent just before the resume reaches no socket ' +
            'of the session',
        waitsOutLossBound: true,
        prove: provePausePastExpiry
    },
    {
        name: 'restart',
        property: 'a session moves from crashed B to C and B restarts: its socket on C is its one open socket, ' +
            'signals arrive at most once, and once the loss bound has passed batches from the sender on A and ' +
            'from a sender on restarted B arrive whole on C',
        waitsOutLossBound: true,
        prove: proveRestart
    },
    {
        name: 'partition',
        property: 'a session moves from B, partitioned from the database, to C: no socket takes a signal twice, ' +
            'the one on cut-off B included; once the loss bound has passed B has closed the socket it held, and ' +
            'a batch arrives whole on C',
        waitsOutLossBound: true,
        prove: provePartition
    }
];
