import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { ProofDirectMessageKind } from '../rtc-signals/create-proof-direct-message.mts';
import { computeRetirementViolations } from './compute-session-ownership-violations.mts';
import { SessionOwnershipMessageBatch } from './session-ownership-message-batch.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

/** How long after the last one a message of a stream leaves. */
const STREAM_INTERVAL_MS = 100;
/** How long the streams run before the fault, so that both sockets on B are seen to take them. */
const STREAM_BEFORE_FAULT_MS = 1_000;
/** How long they run after the session moved: long enough for the lost notice to be repeated three times. */
const STREAM_AFTER_MOVE_MS = 10_000;
/** How long the sockets are watched after the last message. */
const STREAM_QUIET_MS = 1_000;

/** How long the claims are watched while each NOTIFY is refused: they are repeated after 1, 3 and 7 s. */
const REFUSED_NOTIFY_WATCH_MS = 8_000;
/** How often a claim nobody answers is sent within that time. */
const CLAIMS_WHILE_REFUSED = 4;
/** Longer than two repeats of one claim are apart. */
const NEXT_CLAIM_TIMEOUT_MS = 18_000;
const REFUSED_NOTIFY_LOG_LINE = 'session-route-claim notice was not published';
const PUBLISHED_AGAIN_LOG_LINE = /Session route notices are published by NOTIFY again; (\d+) were not\./gu;

interface StreamedMessage {
    readonly sentAtEpochMs: number;
    readonly batch: SessionOwnershipMessageBatch;
}

/**
 * A sender's messages to one session: a signal at each step, and with it a fast message, to the member and to the room by
 * turns. Two streams of one sender so send 20 fast messages a second, which is what a sender may.
 */
class MessageStream {
    readonly #messages: StreamedMessage[] = [];
    readonly #cancel: () => void;

    constructor(send: (kind: ProofDirectMessageKind) => SessionOwnershipMessageBatch) {
        let step = 0;
        const timer = setInterval(() => {
            const fast = step % 2 === 0 ? 'fast-to-member' : 'fast-to-room';
            for (const kind of ['signal', fast] as const) {
                this.#messages.push({ sentAtEpochMs: Date.now(), batch: send(kind) });
            }
            step += 1;
        }, STREAM_INTERVAL_MS);
        this.#cancel = () => clearInterval(timer);
    }

    stop(): void {
        this.#cancel();
    }

    getMessagesSince(sentAtEpochMs: number): readonly SessionOwnershipMessageBatch[] {
        return this.#messages.filter((message) => message.sentAtEpochMs >= sentAtEpochMs).map((message) =>
            message.batch
        );
    }
}

/**
 * A sender on A sends without a pause to two sessions whose sockets B holds. B stops hearing NOTIFYs, or gets no answer
 * from its database at all, and one of the sessions moves to C. The replica links go on: over them B gets the messages
 * for both sessions, and must get C's claim too. So B closes the socket of the session that moved, as at any handover,
 * no message reaches both of its sockets, and none is lost, neither to the session that moved nor to the one that stayed.
 *
 * Messages that left before the proof saw the socket on C open are not judged: they may reach either socket or none.
 */
async function proveMoveHeardOverLinks(
    trial: SessionOwnershipTrial,
    applyFault: () => void
): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties({ recipientOn: 'B', senderOn: 'A' });
    const { recipient, predecessor, sender, senderSession } = parties;
    const stayingSession = await trial.login('alice', 'stays on B');
    const staying = await trial.openSocket(stayingSession, 'B');
    const streamTo = (recipientSessionId: string): MessageStream =>
        new MessageStream((kind) =>
            SessionOwnershipMessageBatch.send({
                phase: 'handover',
                kinds: [kind],
                sender,
                senderSessionId: senderSession.sessionId,
                recipientSessionId,
                room: trial.room
            })
        );
    const startedAtEpochMs = Date.now();
    const toMoving = streamTo(recipient.sessionId);
    const toStaying = streamTo(stayingSession.sessionId);
    try {
        await pauseFor(STREAM_BEFORE_FAULT_MS);
        applyFault();
        const successor = await trial.openSocket(recipient, 'C');
        const handoverAtEpochMs = trial.setHandover();
        await waitForOutcome(() => predecessor.closedByServer, SESSION_RETIREMENT_BOUND_MS);
        await pauseFor(handoverAtEpochMs + STREAM_AFTER_MOVE_MS - Date.now());
        toMoving.stop();
        toStaying.stop();
        await pauseFor(STREAM_QUIET_MS);
        const moved = toMoving.getMessagesSince(handoverAtEpochMs);
        const stayed = toStaying.getMessagesSince(startedAtEpochMs);
        const close = predecessor.closes[0];
        trial.setReadings({
            closedAfterHandoverMs: close === undefined ? null : close.closedAtEpochMs - handoverAtEpochMs,
            closeReason: close === undefined ? null : `${close.code} ${close.reason}`,
            messagesToMovedSession: moved.length,
            messagesOnBothSockets: countOnBoth(moved, predecessor, successor),
            messagesToStayingSession: stayed.length
        });
        return [
            ...computeRetirementViolations(predecessor.toState(), {
                event: 'handover',
                sinceEpochMs: handoverAtEpochMs,
                boundMs: SESSION_RETIREMENT_BOUND_MS
            }),
            ...toCountViolation(
                countOnBoth(moved, predecessor, successor),
                moved.length,
                'reached both sockets of the session that moved'
            ),
            ...computeStreamViolations(moved, successor),
            ...computeStreamViolations(stayed, staying)
        ];
    }
    finally {
        toMoving.stop();
        toStaying.stop();
    }
}

/** The socket takes each message of the stream, and takes it once. */
function computeStreamViolations(
    messages: readonly SessionOwnershipMessageBatch[],
    socket: SessionOwnershipProofSocket
): readonly string[] {
    const frames = messages.map((message) => message.toObservation([socket]).deliveries[0]!.messageFrames);
    const where = `the socket on ${socket.process}`;
    return [
        ...toCountViolation(frames.filter((count) => count === 0).length, messages.length, `never reached ${where}`),
        ...toCountViolation(frames.filter((count) => count > 1).length, messages.length, `reached ${where} repeatedly`)
    ];
}

function countOnBoth(
    messages: readonly SessionOwnershipMessageBatch[],
    predecessor: SessionOwnershipProofSocket,
    successor: SessionOwnershipProofSocket
): number {
    return messages.filter((message) => message.isWholeOn(predecessor) && message.isWholeOn(successor)).length;
}

function toCountViolation(count: number, sent: number, what: string): readonly string[] {
    return count === 0 ? [] : [`${count} of ${sent} messages ${what}`];
}

/**
 * Two sessions move to C, one from A, which was killed and answers nothing until its lease lapses, and one from B. The
 * first claims of C are lost over its links, and its database refuses every NOTIFY of them. So C must go on claiming
 * for both: over the links, which come up again, B hears the claim for its session and closes the older socket, though
 * the claim before it finds nobody. C logs the outage once at its start and once at its end, with how many it cost.
 */
async function proveClaimsWhileNotifyIsRefused(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    await trial.faults.routeThroughDatabaseRelay('C');
    const fromKilled = await trial.login('alice', 'moves from A');
    const fromRunning = await trial.login('bob', 'moves from B');
    await trial.openSocket(fromKilled, 'A');
    const predecessor = await trial.openSocket(fromRunning, 'B');
    trial.faults.refuseNotifies();
    trial.faults.cutLinks();
    await trial.faults.crash('A');
    await trial.openSocket(fromKilled, 'C');
    const successor = await trial.openSocket(fromRunning, 'C');
    const handoverAtEpochMs = trial.setHandover();
    await trial.faults.restoreLinks();
    const linkedAtEpochMs = Date.now();
    await pauseFor(handoverAtEpochMs + REFUSED_NOTIFY_WATCH_MS - Date.now());
    const claimsFromKilled = trial.faults.countRefusedNotifies(fromKilled.sessionId);
    const claimsFromRunning = trial.faults.countRefusedNotifies(fromRunning.sessionId);
    const refusals = claimsFromKilled + claimsFromRunning;

    trial.faults.takeNotifies();
    assert.ok(
        await waitForOutcome(
            () => trial.claims.getClaimTimesEpochMs(fromKilled.sessionId).length > 0,
            NEXT_CLAIM_TIMEOUT_MS
        ),
        'The next claim leaves by NOTIFY'
    );
    await pauseFor(STREAM_QUIET_MS);
    const log = await readFile(trial.faults.getLogPath('C'), 'utf8');
    const reportedOutages = log.split(REFUSED_NOTIFY_LOG_LINE).length - 1;
    const reportedCounts = [...log.matchAll(PUBLISHED_AGAIN_LOG_LINE)].map(([, count]) => Number(count));
    const closedAfterMs = (predecessor.closes[0]?.closedAtEpochMs ?? Date.now()) - handoverAtEpochMs;
    trial.setReadings({
        linkedAfterHandoverMs: linkedAtEpochMs - handoverAtEpochMs,
        closedAfterHandoverMs: closedAfterMs,
        claimsForSessionOfKilledProcess: claimsFromKilled,
        claimsForSessionOfRunningProcess: claimsFromRunning,
        reportedOutages,
        reportedCounts: reportedCounts.join(' ')
    });
    return [
        ...computeRetirementViolations(predecessor.toState(), {
            event: 'handover',
            sinceEpochMs: linkedAtEpochMs,
            boundMs: SESSION_RETIREMENT_BOUND_MS
        }),
        ...(claimsFromKilled >= CLAIMS_WHILE_REFUSED
            ? []
            : [`C claimed the session of A ${claimsFromKilled} times; expected at least ${CLAIMS_WHILE_REFUSED}`]),
        ...(successor.toState().open ? [] : ['the socket on C was closed']),
        ...(reportedOutages === 1 && reportedCounts.length === 1 && reportedCounts[0] === refusals ? [] : [
            `C logged ${reportedOutages} outages that cost ${reportedCounts.join(', ')} notices; ` +
            `expected one that cost ${refusals}`
        ])
    ];
}

/** Sessions that move while the notices of it go over the replica links alone. */
export const SESSION_LINKED_NOTICE_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'lost-notify',
        property: 'a session moves to C from B, to which every NOTIFY is lost and whose links are up: B closes the ' +
            'socket it held within the bound, no message reaches both sockets, and none is lost, also not for a session ' +
            'that stays on B',
        waitsOutLossBound: false,
        prove: (trial) => proveMoveHeardOverLinks(trial, () => trial.faults.loseNotifies())
    },
    {
        name: 'silent-database',
        property: 'a session moves to C from B, whose database answers nothing any more and whose links are up: B ' +
            'closes the socket it held within the bound, no message reaches both sockets, and none is lost, also not for ' +
            'a session that stays on B',
        waitsOutLossBound: false,
        prove: (trial) => proveMoveHeardOverLinks(trial, () => trial.faults.silenceDatabase())
    },
    {
        name: 'refused-notify',
        property: 'two sessions move to C, whose database refuses every NOTIFY of its claims and whose first claims ' +
            'are lost over the links, one from A, which was killed, and one from B: C repeats both claims, B closes the ' +
            'socket it held within the bound once the links are up, and C logs the outage once, with its count',
        waitsOutLossBound: false,
        prove: proveClaimsWhileNotifyIsRefused
    }
];
