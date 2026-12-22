import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import { computeSessionResumeViolations } from './compute-session-resume-violations.mts';
import { readSessionGeneration } from './read-session-generation.mts';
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
 * The recipient starts on B, the process each scenario faults, and moves to C; the sender is on A. A is never
 * faulted: it is the run's only process with queue workers, and without them no process issues a socket ticket.
 */
const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'B', senderOn: 'A' };

/**
 * (e) B is paused (SIGSTOP) holding the recipient's socket, and the recipient connects on C. A batch sent at once
 * is held only to at-most-once: until B's lease has provably lapsed, a correct server may drop it. Once the loss
 * bound has passed since the pause, settled batches must arrive whole on C. Then B resumes: it is fenced, so the
 * socket it still holds takes no frame at all from then on and B closes it within the bound.
 */
async function provePausePastExpiry(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    const { recipient: session, predecessor } = parties;
    const earlierGeneration = await readSessionGeneration({ trial, session, readOn: 'B', earlierGeneration: null });
    await trial.suspend('B');
    const pausedAtEpochMs = Date.now();
    const successor = await trial.openSocket(session, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const successorGeneration = await readSessionGeneration({ trial, session, readOn: 'C', earlierGeneration });
    await trial.sendBatch(parties, {
        phase: 'handover',
        recipientSockets: [predecessor, successor],
        isSettled: (batch) => batch.isWholeOn(successor),
        timeoutMs: UNCERTAIN_DELIVERY_TIMEOUT_MS,
        senderRefusal: 'fails-setup'
    });
    await pauseFor(pausedAtEpochMs + trial.holderLossBoundMs + LOSS_BOUND_MARGIN_MS - Date.now());
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [predecessor] });
    const resumedAtEpochMs = Date.now();
    await trial.resume('B');
    await waitForOutcome(() => !predecessor.open, SESSION_RETIREMENT_BOUND_MS);
    await pauseFor(RESUME_QUIET_MS);
    const afterResume = predecessor.getFramesSince(resumedAtEpochMs);
    const naming = afterResume.filter((frame) => JSON.stringify(frame).includes(successorGeneration));
    trial.setReadings({
        pausedAtEpochMs,
        resumedAtEpochMs,
        framesAfterResume: afterResume.length,
        framesAfterResumeByTopic: JSON.stringify(countByTopic(afterResume.map((frame) => frame.route.topicId))),
        successorGenerationFramesAfterResume: naming.length,
        lastFrameAfterResumeMs: afterResume.length === 0 ? null : predecessor.lastFrameAtEpochMs! - resumedAtEpochMs
    });
    return [
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            // A paused process closes nothing: its socket is owed a close from the resume, judged below.
            retired: [],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        }),
        ...computeSessionResumeViolations({
            socket: predecessor.toState(),
            deadline: { event: 'resume', sinceEpochMs: resumedAtEpochMs, boundMs: SESSION_RETIREMENT_BOUND_MS },
            framesAfterResume: afterResume.length,
            successorGenerationFramesAfterResume: naming.length
        })
    ];
}

/**
 * (f) B crashes holding the recipient's socket, which the client sees close, and the recipient connects on C.
 * Settled batches must arrive whole on C, each signal once, both while B is down and after B started again.
 */
async function proveRestart(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const parties = await trial.connectParties(PLACEMENT);
    await trial.crash('B');
    const closed = await waitForOutcome(() => !parties.predecessor.open, CRASH_CLOSE_TIMEOUT_MS);
    assert.ok(closed, 'The crash of B closes the socket it held');
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const recipients = { survivors: [successor], retired: [parties.predecessor] };
    const recoveredWhileDown = await trial.sendUntilWhole(parties, recipients);
    await trial.restart('B');
    trial.setReadings({ restartedAtEpochMs: Date.now() });
    const recoveredAfterRestart = await trial.sendUntilWhole(parties, recipients);
    return computeSessionOwnershipViolations({
        handoverAtEpochMs,
        boundMs: SESSION_RETIREMENT_BOUND_MS,
        retired: [parties.predecessor.toState()],
        successors: [successor.toState()],
        batches: trial.getBatches(),
        recovered: recoveredWhileDown && recoveredAfterRestart,
        lateClose: null
    });
}

/**
 * (g) B is partitioned from the database, and stays so, holding the recipient's socket; the recipient connects on
 * C. A sender on A and a second sender on B itself each send at once, held only to at-most-once. Once the loss
 * bound has passed since the cut, B is past its own deadline to fail closed: it has closed the socket, a batch
 * from the sender on B reaches no socket the session left, and settled batches from A arrive whole on C.
 */
async function provePartition(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    const { recipient: session, predecessor } = parties;
    const localSenderSession = await trial.login('bob', 'sender on B');
    const local = {
        ...parties,
        senderSession: localSenderSession,
        sender: await trial.openSocket(localSenderSession, 'B')
    };
    const cutAtEpochMs = trial.cutDatabaseRelay();
    const successor = await trial.openSocket(session, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const uncertain: SessionOwnershipTrial.BatchPlan = {
        phase: 'handover',
        recipientSockets: [predecessor, successor],
        isSettled: (batch) => batch.isWholeOn(successor) || batch.isWholeOn(predecessor),
        timeoutMs: UNCERTAIN_DELIVERY_TIMEOUT_MS,
        // A process that cannot reach the database may refuse its own sender.
        senderRefusal: 'allowed'
    };
    await trial.sendBatch(parties, uncertain);
    await trial.sendBatch(local, uncertain);
    await pauseFor(cutAtEpochMs + trial.holderLossBoundMs + LOSS_BOUND_MARGIN_MS - Date.now());
    const recovered = await trial.sendUntilWhole(parties, { survivors: [successor], retired: [predecessor] });
    trial.setReadings({ cutAtEpochMs, senderOnPartitionedProcessOpen: String(local.sender.open) });
    if (local.sender.open) {
        await trial.sendBatch(local, { ...uncertain, phase: 'settled' });
    }
    return [
        ...computeSessionOwnershipViolations({
            handoverAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS,
            // A partitioned process cannot learn of the handover: its socket is owed a close by its own deadline.
            retired: [],
            successors: [successor.toState()],
            batches: trial.getBatches(),
            recovered,
            lateClose: null
        }),
        ...computeRetirementViolations(predecessor.toState(), {
            event: 'partition',
            sinceEpochMs: cutAtEpochMs,
            boundMs: trial.holderLossBoundMs + LOSS_BOUND_MARGIN_MS
        })
    ];
}

function countByTopic(topicIds: readonly string[]): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const topicId of topicIds) {
        counts[topicId] = (counts[topicId] ?? 0) + 1;
    }
    return counts;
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
            'while B is down and after B restarted arrive whole on C, each signal once',
        prove: proveRestart
    },
    {
        name: 'partition',
        property: 'a session moves from B, partitioned from the database, to C: signals arrive at most once; once ' +
            'the loss bound has passed B has closed the socket it held and sends nothing to it, and a batch ' +
            'arrives whole on C',
        prove: provePartition
    }
];
