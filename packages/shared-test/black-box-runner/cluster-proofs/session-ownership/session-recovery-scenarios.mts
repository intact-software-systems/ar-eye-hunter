import { AppTopics } from '@shared/api/api-config.ts';
import { INBOX_OUTBOX_ENGINE_MAX_IDLE_MS } from '@shared/services/inbox-outbox-engine.ts';
import assert from 'node:assert/strict';
import {
    computeRetirementViolations,
    computeSessionOwnershipViolations
} from './compute-session-ownership-violations.mts';
import { readOwnClientStateSends, type OwnClientStateSend } from './read-own-client-state-sends.mts';
import {
    computeFrameCountsByTopic,
    resolveClientStateFramesNaming,
    SESSION_OWNERSHIP_PROCESSES,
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
/** A process that stops lets the disconnects of its sockets run 20 s later. */
const STOPPED_PROCESS_ROUTE_RECOVERY_BOUND_MS = 20_000 + ROUTE_RECOVERY_BOUND_MS;
/** Longer than the 16 s two repeats of one claim are at most apart: a claim still unanswered is heard within it. */
const CLAIM_SILENCE_MS = 18_000;

/** How far apart a process compares its sockets with the database, the first time this long after its start. */
const COMPARISON_INTERVAL_MS = 15_000;
/** The least time B holds the older socket for the renames: a move that would leave less waits out the comparison. */
const RENAME_WINDOW_MS = 10_000;
/** How long after its time a comparison is counted as over: its read, and a timer a loaded machine runs late. */
const COMPARISON_SETTLE_MS = 1_000;

/**
 * How often the moved session renames its principal through B while B still holds its older socket. A stored row goes
 * to whichever process reserves it first: in the logs read B woke about 45 ms after its own commit and A and C on
 * the notice about 20 ms after it, and the process that took a session's row tended to take the next ones. With all
 * three running, B took between none and all of these rows. A and C are therefore paused for the renames, as the
 * process-fault scenarios pause B, so every row is B's to take.
 */
const UNTOLD_RENAMES = 3;
/** How often a room co-member of the moved session renames its own principal through B before those renames. */
const UNTOLD_CO_MEMBER_RENAMES = 1;
/**
 * A rename stores a snapshot for each session of its principal, an event, and a co-member view for the room's other
 * principal. The moved session is its principal's one session.
 */
const ROWS_A_RENAME = 3;
/** The co-member has two sessions, the sender on A and the sender on B. */
const ROWS_A_CO_MEMBER_RENAME = 4;
/**
 * How long B has to send the rows of one principal's renames. It hears no notice of them, and after an idle time its
 * queue looks for work no more often than the idle ceiling; the rest is for the renames and a loaded machine.
 */
const HOLDER_SEND_TIMEOUT_MS = INBOX_OUTBOX_ENGINE_MAX_IDLE_MS + 3_000;
/** Every row the co-member's renames store. */
const CO_MEMBER_RENAME_ROWS = UNTOLD_CO_MEMBER_RENAMES * ROWS_A_CO_MEMBER_RENAME;
/** Begins each display name of the moved session, which the snapshot of a rename carries to the socket that takes it. */
const UNTOLD_RENAME_MARKER = 'untold-rename-';
/** Begins each display name of the co-member, which the co-member view of a rename carries to the socket that takes it. */
const UNTOLD_CO_MEMBER_RENAME_MARKER = 'untold-co-member-rename-';
/** How long the renames' snapshots have to reach the socket on C once C runs again. */
const RENAME_DELIVERY_TIMEOUT_MS = 5_000;

/** How long one batch from the process that has not heard waits for B to close the old socket before the next leaves. */
const UNHEARD_BATCH_INTERVAL_MS = 1_000;

/** The sender is on A; B, behind the database relay, holds the recipient's socket, and C takes the session over. */
const PLACEMENT: SessionOwnershipTrial.Placement = { recipientOn: 'B', senderOn: 'A' };

/**
 * The session's new process repeats its claim while it awaits the old one, so its route is uncertain at every claim
 * heard. Watches long enough past the bound for a claim that is still unanswered to be heard again.
 */
async function readRouteRecoveryViolations(
    trial: SessionOwnershipTrial,
    { recipient, predecessor }: SessionOwnershipTrial.Parties,
    { handoverAtEpochMs, boundMs }: Readonly<{ handoverAtEpochMs: number; boundMs: number; }>
): Promise<readonly string[]> {
    const closedAtEpochMs = predecessor.closes[0]?.closedAtEpochMs ?? Date.now();
    await pauseFor(closedAtEpochMs + boundMs + CLAIM_SILENCE_MS - Date.now());
    const claims = trial.claims.getClaimTimesEpochMs(recipient.sessionId);
    const lastClaim = claims.at(-1);
    trial.setReadings({
        claims: claims.length,
        lastClaimAfterHandoverMs: lastClaim === undefined ? null : lastClaim - handoverAtEpochMs,
        oldSocketClosedAfterHandoverMs: closedAtEpochMs - handoverAtEpochMs
    });
    assert.ok(lastClaim !== undefined, 'The new process claims the session from the process of its old connection');
    return lastClaim <= closedAtEpochMs + boundMs ? [] : [
        `the session's new process still claimed it ${lastClaim - closedAtEpochMs} ms after the old socket closed; ` +
        `expected its route certain within ${boundMs} ms`
    ];
}

/**
 * (i) B answers no claim any more and is then asked to stop in order (SIGTERM) while it holds the recipient's old
 * socket: the claim of C came as B stopped listening, or the release of B was lost. The loss of B's notices, which
 * takes its links too, makes that moment certain. The session's one open socket is then the one on C, and it is served
 * there at once. B lets the disconnect of the older connection run 20 s later, and C must find out by itself soon after
 * that B holds none, long before the lease of B lapses.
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
        ...await readRouteRecoveryViolations(trial, parties, {
            handoverAtEpochMs,
            boundMs: STOPPED_PROCESS_ROUTE_RECOVERY_BOUND_MS
        }),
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
 * (j) Every notice to B is lost, the NOTIFYs and with its links what goes over them, while its queries and its lease
 * renewals go on, and the recipient connects on C: the claim of C and its repeats never reach B. B must find the newer
 * connection in the database and close its socket, and C, which B never answers, must find that B's record of the old
 * connection is gone. Until B closes it, the socket B holds is the session's older one. Two things are put to B in that
 * time, one after the other.
 *
 * First the sender on A, a co-member of the session's room, renames its principal through B, and then the session
 * renames its own. The co-member view of the sender's rename, which is stored for the session, and the session's own
 * rows name the connection on C, and whichever process takes one from the queue sends it: B hears no notice, so only
 * the rows B takes itself can reach the socket it holds, and of those it must write none to it (D1154). A and C are
 * paused for the renames, about one second, so B takes them all; how many it sent is read from B's log. A run in which
 * B sent none of either while it held the socket, or in which a rename did not reach C before B closed it, judged
 * nothing and is a setup failure. B compares its connections at fixed times from its start, and the setup before the
 * move takes longer on a loaded machine: a move that would leave the renames too little time before the next comparison
 * waits until that one is over. The pause comes after C's connect and ends before B compares connections, so what B is
 * not told, when it closes the socket and how long C awaits it are as without the renames.
 *
 * Then, with A and C running again, a second sender on B itself sends until B closes the socket. Until B finds the
 * newer connection it holds the session's connection by its own view, so what that sender sends reaches the old
 * socket alone: the stated limit of D1254, which lasts no longer than B takes to close that socket. Those batches
 * are held to at-most-once; once B closed the socket, a batch from the sender on B arrives whole on C, for which the
 * links of B come up again: by then C has been seen to claim no more, so no claim goes over them. The renames
 * come first because these batches run until the close and the renames need the socket open. The sender's batches
 * go from B's own socket to B's own relay, and its login, the one call of its through A, is made before the move.
 */
async function proveLostNotices(trial: SessionOwnershipTrial): Promise<readonly string[]> {
    const holderReadyAtEpochMs = await trial.faults.routeThroughDatabaseRelay('B');
    const parties = await trial.connectParties(PLACEMENT);
    const senderSession = await trial.login('bob', 'sender on B');
    const local = { ...parties, senderSession, sender: await trial.openSocket(senderSession, 'B') };
    await trial.settleConnectFrames(parties.predecessor);
    await trial.settleConnectFrames(parties.sender);
    // The client-state rows of the second sender's own connect are sent before B stops hearing, so none is B's to
    // send in the window.
    await trial.settleConnectFrames(local.sender);
    // Each sender's connect also stores a co-member view for the recipient, which names the connection on B: the
    // socket B holds is owed both, and has them before the session moves, so none is taken for a row of the move.
    await trial.settleCoMemberViews(parties.predecessor, 2);
    trial.setReadings({ waitedOutComparisonMs: await waitForRenameWindow(holderReadyAtEpochMs) });
    trial.faults.loseNotices();
    // Counted and not timed: the last awaited view may arrive in the millisecond in which the move begins.
    const framesBeforeMove = parties.predecessor.frames.length;
    const successor = await trial.openSocket(parties.recipient, 'C');
    const handoverAtEpochMs = trial.setHandover();
    const renames = await writeRenamesOnlyHolderSends(trial, { ...parties, successor });
    await sendWhileUnheard(trial, {
        local,
        successor,
        deadlineEpochMs: handoverAtEpochMs + UNTOLD_RETIREMENT_BOUND_MS
    });
    setUntoldCloseReadings(trial, parties.predecessor, handoverAtEpochMs);
    const staleViolations = readStaleClientStateViolations(trial, {
        predecessor: parties.predecessor,
        successor,
        framesBeforeMove,
        renames
    });
    const recipients = { survivors: [successor], retired: [parties.predecessor] };
    const recovered = await trial.sendUntilWhole(parties, recipients);
    const routeViolations = await readRouteRecoveryViolations(trial, parties, {
        handoverAtEpochMs,
        boundMs: ROUTE_RECOVERY_BOUND_MS
    });
    const unlinkedViolations = await sendWithoutLinks(trial, local, recipients);
    await trial.faults.restoreLinks();
    const recoveredFromUnheardProcess = await trial.sendUntilWhole(local, recipients);
    return [
        ...staleViolations,
        ...routeViolations,
        ...unlinkedViolations,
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

/**
 * Waits out the next comparison of a process, ready since the instant, when it comes within the time the renames
 * need. Answers how long it waited: 0 where the time left is enough.
 */
async function waitForRenameWindow(readyAtEpochMs: number): Promise<number> {
    const untilComparisonMs = COMPARISON_INTERVAL_MS - (Date.now() - readyAtEpochMs) % COMPARISON_INTERVAL_MS;
    if (untilComparisonMs >= RENAME_WINDOW_MS) {
        return 0;
    }
    const waitMs = untilComparisonMs + COMPARISON_SETTLE_MS;
    await pauseFor(waitMs);
    return waitMs;
}

/**
 * A batch from B to the session on C while the links of B are down: B counts each signal and each fast message as dropped
 * on every link it lists, which are those to the other processes and, for a while, one to a process that ran before.
 * That none arrives is judged with the other batches at the end of the scenario, when the links have been up again.
 */
async function sendWithoutLinks(
    trial: SessionOwnershipTrial,
    local: SessionOwnershipTrial.Parties,
    { survivors, retired }: SessionOwnershipTrial.Recipients
): Promise<readonly string[]> {
    const before = await trial.faults.readLinksDown('B');
    const { sentByKind } = await trial.sendBatch(local, {
        phase: 'unlinked',
        recipientSockets: [...retired, ...survivors],
        isSettled: () => true,
        timeoutMs: 0,
        senderRefusal: 'fails-setup'
    });
    const after = await trial.faults.readLinksDown('B');
    const { signal = 0, 'fast-to-member': toMember = 0, 'fast-to-room': toRoom = 0 } = sentByKind;
    const drops = {
        signals: { sent: signal, dropped: after.signalsDropped - before.signalsDropped },
        fast: { sent: toMember + toRoom, dropped: after.fastDropped - before.fastDropped }
    };
    trial.setReadings({
        linksDown: after.listed,
        signalsDroppedOnLinksDown: drops.signals.dropped,
        fastDroppedOnLinksDown: drops.fast.dropped
    });
    // The process that ran before can leave the list meanwhile.
    const [fewest, most] = [Math.min(before.listed, after.listed), Math.max(before.listed, after.listed)];
    assert.ok(fewest >= SESSION_OWNERSHIP_PROCESSES.length - 1, `B lists ${fewest} links as down`);
    return Object.entries(drops)
        .filter(({ 1: { sent, dropped } }) => dropped < sent * fewest || dropped > sent * most)
        .map(([delivery, { sent, dropped }]) =>
            `B counted ${dropped} drops of ${sent} ${delivery}; expected one for each of its ${fewest} to ${most} links that are down`
        );
}

interface SendWhileUnheardInput {
    /** The recipient with the sender connected to the process that has not heard. */
    readonly local: SessionOwnershipTrial.Parties;
    readonly successor: SessionOwnershipProofSocket;
    readonly deadlineEpochMs: number;
}

/**
 * Batches from the sender on B, one after another, until B closed the session's old socket or the bound passed.
 * Where each message arrived is a reading; the first batch finding the socket already closed exercises nothing.
 */
async function sendWhileUnheard(trial: SessionOwnershipTrial, input: SendWhileUnheardInput): Promise<void> {
    const { local, successor, deadlineEpochMs } = input;
    const { predecessor } = local;
    const totals = { unheardMessagesSent: 0, unheardMessagesOnPredecessor: 0, unheardMessagesOnSuccessor: 0 };
    while (!predecessor.closedByServer && Date.now() < deadlineEpochMs) {
        const batch = await trial.sendBatch(local, {
            phase: 'handover',
            recipientSockets: [predecessor, successor],
            isSettled: () => predecessor.closedByServer,
            timeoutMs: UNHEARD_BATCH_INTERVAL_MS,
            senderRefusal: 'fails-setup'
        });
        totals.unheardMessagesSent += batch.messagesSent;
        totals.unheardMessagesOnPredecessor += batch.deliveries[0]?.distinctMessages ?? 0;
        totals.unheardMessagesOnSuccessor += batch.deliveries[1]?.distinctMessages ?? 0;
    }
    trial.setReadings(totals);
    if (totals.unheardMessagesOnPredecessor === 0) {
        trial.addNotExercised(
            'a sender on the process that has not heard: B closed the old socket before a message reached it'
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
    await trial.faults.restoreNotices();
    await waitForOutcome(() => predecessor.closedByServer, UNTOLD_RETIREMENT_BOUND_MS);
    setUntoldCloseReadings(trial, predecessor, handoverAtEpochMs);
    return computeRetirementViolations(predecessor.toState(), {
        event: 'handover',
        sinceEpochMs: handoverAtEpochMs,
        boundMs: UNTOLD_RETIREMENT_BOUND_MS
    });
}

/**
 * (l) Every NOTIFY to B is held back, and its links are down, while the recipient moves from B to C and back to B. Then
 * B gets them in their order, C's claim first: it names an older connection than the one B holds by now, which must
 * stay open.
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
    await trial.faults.restoreNotices();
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

/** The renames made through B while only B ran, and what B's log shows it sent of them while its socket was open. */
interface UntoldRenames {
    /** The display names the moved session gave its principal. */
    readonly names: readonly string[];
    /** The display names the co-member gave its own principal before. */
    readonly coMemberNames: readonly string[];
    /** Every client-state row B sent since the first rename, of either principal's renames. */
    readonly sentByHolder: readonly OwnClientStateSend[];
    /** The co-member views B sent before the moved session's first rename: each is stored for the moved session. */
    readonly coMemberViewsSentByHolder: readonly OwnClientStateSend[];
}

/** One principal's renames through B, and the rows B's log shows it sent since the first rename of the pause. */
interface HolderRenameSends {
    readonly names: readonly string[];
    readonly sentByHolder: readonly OwnClientStateSend[];
    readonly waitMs: number;
    /** Whether the time for B to send every row of the renames ran out. */
    readonly waitRanOut: boolean;
}

interface UntoldRenameInput extends SessionOwnershipTrial.Parties {
    readonly successor: SessionOwnershipProofSocket;
}

/**
 * Renames the sender's principal through B while A and C are paused, then the recipient's, and runs A and C again
 * once B's log shows the renames' rows sent, or the time for that ran out. The recipient's renames store co-member
 * views too, for the sender's sessions, so those of the sender's renames are read before the first of them. What B
 * sent is read while its socket is still open: after its close B sends the rows of the socket's disconnect.
 */
async function writeRenamesOnlyHolderSends(
    trial: SessionOwnershipTrial,
    input: UntoldRenameInput
): Promise<UntoldRenames> {
    await trial.settleConnectFrames(input.successor);
    // The connect on C stored a co-member view for the sender, its first. B may take that row, so the sender has it
    // before B's sends are counted, and none of them is taken for a row of the renames.
    await trial.settleCoMemberViews(input.sender, 1);
    trial.setReadings({ pausesOfOthers: await trial.faults.suspendOutsideTransactions(['A', 'C']) });
    const startedAtEpochMs = Date.now();
    const coMember = await writeRenamesThroughHolder(trial, {
        session: input.senderSession,
        marker: UNTOLD_CO_MEMBER_RENAME_MARKER,
        count: UNTOLD_CO_MEMBER_RENAMES,
        sendsSinceEpochMs: startedAtEpochMs,
        sendsAwaited: CO_MEMBER_RENAME_ROWS
    });
    const own = await writeRenamesThroughHolder(trial, {
        session: input.recipient,
        marker: UNTOLD_RENAME_MARKER,
        count: UNTOLD_RENAMES,
        sendsSinceEpochMs: startedAtEpochMs,
        sendsAwaited: CO_MEMBER_RENAME_ROWS + UNTOLD_RENAMES * ROWS_A_RENAME
    });
    trial.setReadings({
        coMemberHolderSendWaitMs: coMember.waitMs,
        coMemberHolderSendWaitRanOut: coMember.waitRanOut,
        holderSendWaitMs: own.waitMs,
        holderSendWaitRanOut: own.waitRanOut
    });
    assert.ok(input.predecessor.open, 'B still holds the older socket once it sent the renames\' rows');
    await Promise.all([trial.faults.resume('A'), trial.faults.resume('C')]);
    await waitForOutcome(
        () => {
            const since = input.successor.getFramesSince(startedAtEpochMs);
            return [...own.names, ...coMember.names].every((name) =>
                resolveClientStateFramesNaming(since, [name]).length > 0
            );
        },
        RENAME_DELIVERY_TIMEOUT_MS
    );
    return {
        names: own.names,
        coMemberNames: coMember.names,
        sentByHolder: own.sentByHolder,
        coMemberViewsSentByHolder: coMember.sentByHolder.filter((send) =>
            send.topicId === AppTopics.clientStateCoMemberView
        )
    };
}

interface HolderRenameInput {
    readonly session: SessionOwnershipTrial.Parties['recipient'];
    readonly marker: string;
    readonly count: number;
    /** B's sends are counted from here: the first rename of the pause, whichever principal made it. */
    readonly sendsSinceEpochMs: number;
    /** How many rows B's log shows sent since then once every row of these renames is sent. */
    readonly sendsAwaited: number;
}

/** Renames the session's principal through B, and waits until B's log shows every row of the renames sent. */
async function writeRenamesThroughHolder(
    trial: SessionOwnershipTrial,
    input: HolderRenameInput
): Promise<HolderRenameSends> {
    const startedAtEpochMs = Date.now();
    const names = Array.from({ length: input.count }, (_name, index) => `${input.marker}${index + 1}`);
    for (const name of names) {
        await trial.writePrincipalDisplayName(input.session, 'B', name);
    }
    let sentByHolder = await readHolderSends(trial, input.sendsSinceEpochMs);
    while (sentByHolder.length < input.sendsAwaited && Date.now() < startedAtEpochMs + HOLDER_SEND_TIMEOUT_MS) {
        await pauseFor(50);
        sentByHolder = await readHolderSends(trial, input.sendsSinceEpochMs);
    }
    return {
        names,
        sentByHolder,
        waitMs: Date.now() - startedAtEpochMs,
        waitRanOut: sentByHolder.length < input.sendsAwaited
    };
}

/** The client-state rows B took from the queue and sent itself since a time, by its log. */
async function readHolderSends(
    trial: SessionOwnershipTrial,
    sinceEpochMs: number
): Promise<readonly OwnClientStateSend[]> {
    return (await readOwnClientStateSends(trial.faults.getLogPath('B'))).filter((send) =>
        send.atEpochMs >= sinceEpochMs
    );
}

interface UntoldSocketObservations {
    readonly predecessor: SessionOwnershipProofSocket;
    readonly successor: SessionOwnershipProofSocket;
    /** How many frames the predecessor had taken just before the session connected on C. */
    readonly framesBeforeMove: number;
    readonly renames: UntoldRenames;
}

/**
 * The client-state frames the socket B held took once the session was connecting on C. Before that the socket had
 * every client-state frame it was owed: those of its own connect, and the co-member view of each sender's connect.
 * The client-state rows stored for the session from then until the socket's close are those of its connect on C, of
 * its renames and of the co-member's renames, and each names the connection on C. So each such frame is one created
 * after the reconnect, which the socket must not take: one of the session's own rows, or a co-member view.
 *
 * Controls keep a silent socket from passing for a refusal. A frame of every rename of either principal reached C's
 * socket before B's close, so the rows were stored and sent while B held the socket. And B's log times rows that B
 * sent itself while only B ran and its socket was open: a co-member view before the session renamed, so one of the
 * co-member's rename, and more rows in all than the co-member's renames store, so one of the session's own. The
 * connects were over and the renames were the only client-state writes then.
 */
function readStaleClientStateViolations(
    trial: SessionOwnershipTrial,
    observed: UntoldSocketObservations
): readonly string[] {
    const { predecessor, successor, framesBeforeMove } = observed;
    const { names, coMemberNames, sentByHolder, coMemberViewsSentByHolder } = observed.renames;
    const closedAtEpochMs = predecessor.closes[0]?.closedAtEpochMs;
    assert.ok(closedAtEpochMs !== undefined, 'B closed the socket it held, so the time it held it is known');
    const stale = predecessor.frames.slice(framesBeforeMove).filter((frame) =>
        frame.route.topicId.startsWith('client-state.')
    );
    const staleViews = stale.filter((frame) => frame.route.topicId === AppTopics.clientStateCoMemberView);
    const staleOwn = stale.filter((frame) => !staleViews.includes(frame));
    const afterClose = new Set(successor.getFramesSince(closedAtEpochMs));
    const whileHeld = successor.frames.filter((frame) => !afterClose.has(frame));
    const toNamedWhileHeld = (renames: readonly string[]): readonly string[] =>
        renames.filter((name) => resolveClientStateFramesNaming(whileHeld, [name]).length > 0);
    trial.setReadings({
        staleClientStateFrames: stale.length,
        staleClientStateFramesByTopic: computeFrameCountsByTopic(stale),
        renames: names.length,
        successorRenamesWhileHeld: toNamedWhileHeld(names).length,
        clientStateRowsSentByHolder: sentByHolder.length,
        clientStateRowsHolderSentLive: sentByHolder.filter((send) => send.deliveryStatus === 'sent-live').length,
        coMemberRenames: coMemberNames.length,
        successorCoMemberRenamesWhileHeld: toNamedWhileHeld(coMemberNames).length,
        coMemberViewRowsSentByHolder: coMemberViewsSentByHolder.length,
        coMemberViewRowsHolderSentLive: coMemberViewsSentByHolder.filter((send) => send.deliveryStatus === 'sent-live')
            .length
    });
    assert.deepEqual(
        toNamedWhileHeld(names),
        names,
        'C\'s socket took a client-state frame of every rename while B held the older socket'
    );
    assert.deepEqual(
        toNamedWhileHeld(coMemberNames),
        coMemberNames,
        'C\'s socket took a co-member view of every rename of the co-member while B held the older socket'
    );
    assert.ok(
        sentByHolder.length > CO_MEMBER_RENAME_ROWS,
        'B itself sent a client-state row of the session\'s renames while it held the socket'
    );
    assert.ok(
        coMemberViewsSentByHolder.length > 0,
        'B itself sent a co-member view of the co-member\'s renames while it held the socket'
    );
    return [
        ...(staleOwn.length === 0 ? [] : [
            `the socket B held took ${staleOwn.length} client-state frames of the session's own rows after the ` +
            `session connected on C (${JSON.stringify(computeFrameCountsByTopic(staleOwn))}), of ` +
            `${sentByHolder.length} rows B sent itself; expected none`
        ]),
        ...(staleViews.length === 0 ? [] : [
            `the socket B held took ${staleViews.length} co-member views after the session connected on C, of ` +
            `${coMemberViewsSentByHolder.length} co-member view rows B sent itself; expected none`
        ])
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
            'open socket, and C awaits B no longer than the disconnect B leaves for 20 s later, long before its lease lapses',
        waitsOutLossBound: false,
        prove: provePlannedRestart
    },
    {
        name: 'lost-notices',
        property:
            'a session moves to C from B, to which every notice is lost: B closes the socket it held within the ' +
            'reconciliation bound and writes it no client-state frame of the connection on C meanwhile, and C then ' +
            'awaits B no longer than the recovery bound; what a sender on B sends until the close arrives at most ' +
            'once, and after it a batch from that sender arrives whole on C',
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
