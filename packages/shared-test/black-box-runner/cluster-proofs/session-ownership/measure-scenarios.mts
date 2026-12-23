/**
 * EXPERIMENT, never merge. Measurements for the decision "what happens to an RTC signal while a session's route is
 * uncertain", run under each `ROUTE_RULE` (today, drop, newest). They judge nothing: every scenario answers no
 * violation, prints one JSON line per session and one summary line, and appends both to
 * `route-rule-measure.jsonl` in the run's artifact directory. They are carried out only when named in
 * `SESSION_OWNERSHIP_SCENARIOS`.
 *
 * Old socket: the session's first connection, on B. New socket: its later connection, on C. The sender is on A unless
 * a scenario says otherwise. A signal is counted by its message id on the proof's own sockets.
 */
import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import {
    createRallarCrdtCatchUpRequestEnvelope,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID
} from '@shared/crdt/crdt-durable-log.ts';
import { RALLAR_CRDT_APP_TOPIC_ID } from '@shared/crdt/crdt-types.ts';
import assert from 'node:assert/strict';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import type { ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipScenario } from './session-ownership-scenario.mts';
import { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor, waitForOutcome } from './wait-for-outcome.mts';

type Fault = 'healthy' | 'frozen' | 'killed';
type Sample = Readonly<Record<string, unknown>>;

/** A whole number from the environment; a value that is none is a mistake in the run, not a default. */
function readSetting(name: string, fallback: number): number {
    const text = process.env[name];
    if (text === undefined || text.trim() === '') {
        return fallback;
    }
    const value = Number(text);
    assert.ok(Number.isInteger(value) && value >= 0, `${name} is a whole number, got ${text}`);
    return value;
}

/** Sessions of each delivery scenario, and how often its body is repeated on a cluster made whole again. */
const SESSIONS = readSetting('MEASURE_SESSIONS', 10);
const REPEATS = Math.max(1, readSetting('MEASURE_REPEATS', 1));
/** Sessions of the `measure-*` scenarios, which time only the opening (as in the patch of #1229). */
const OPEN_SESSIONS = readSetting('MEASURE_COUNT', 20);
/** Shifts the fault within the lease renewal; vary it between runs. */
const PHASE_MS = readSetting('MEASURE_PHASE_MS', 0);
/** A batch is sent again this long after the last, until one is whole on the new socket. */
const RESEND_MS = readSetting('DELIVERY_RESEND_MS', 10_000);
const DELIVERY_LIMIT_MS = readSetting('DELIVERY_LIMIT_MS', 130_000);
/** How long frozen B stays frozen after the first batch was sent. */
const THAW_AFTER_MS = readSetting('THAW_AFTER_MS', 2_000);
/** How long thawed B has to close the old socket before the scenario stops waiting. */
const THAW_CLOSE_LIMIT_MS = 20_000;
/** How long deaf B has to close the old socket: its comparison with the database runs every 15 s. */
const UNHEARD_CLOSE_LIMIT_MS = 30_000;
const UNHEARD_BATCH_MS = readSetting('UNHEARD_BATCH_MS', 1_000);
/** After B closed the old socket: how long batches go on, for the time until one is whole on the new socket. */
const UNHEARD_RECOVERY_LIMIT_MS = 15_000;
const SIGNALS_PER_BATCH = 5;
/** How long sockets are watched after the last batch before the counts are read. */
const QUIET_MS = 1_500;
/** How long the API processes' logs are given to reach their files before `ROUTE-DROP` lines are counted. */
const LOG_SETTLE_MS = 1_000;

const RULE = process.env.ROUTE_RULE ?? 'today';

interface SentBatch {
    readonly sentAtEpochMs: number;
    readonly batch: SessionOwnershipSignalBatch;
}

interface SignalCounts {
    readonly sent: number;
    readonly both: number;
    readonly oldOnly: number;
    readonly newOnly: number;
    readonly neither: number;
}

function sendBatch(
    sender: SessionOwnershipProofSocket,
    senderSession: ProofSession,
    recipient: ProofSession
): SentBatch {
    const sentAtEpochMs = Date.now();
    const batch = SessionOwnershipSignalBatch.send({
        phase: 'handover',
        signalCount: SIGNALS_PER_BATCH,
        sender,
        senderSessionId: senderSession.sessionId,
        recipientSessionId: recipient.sessionId
    });
    return { sentAtEpochMs, batch };
}

/** The message ids of the RTC signals a socket took, each once however often it arrived. */
function readSignalIds(socket: SessionOwnershipProofSocket, sinceEpochMs = 0): ReadonlySet<string> {
    return new Set(
        socket.getFramesSince(sinceEpochMs)
            .filter((frame) => frame.route.topicId === AppTopics.rtcSignaling)
            .map((frame) => frame.id.msgId)
    );
}

function countSignalFrames(socket: SessionOwnershipProofSocket, sinceEpochMs: number): number {
    return socket.getFramesSince(sinceEpochMs).filter((frame) => frame.route.topicId === AppTopics.rtcSignaling).length;
}

/** Where each signal of the batches arrived, read from the two sockets as they stand now. */
function countSignals(
    batches: readonly SentBatch[],
    oldSocket: SessionOwnershipProofSocket,
    newSocket: SessionOwnershipProofSocket
): SignalCounts {
    const onOld = readSignalIds(oldSocket);
    const onNew = readSignalIds(newSocket);
    const counts = { sent: 0, both: 0, oldOnly: 0, newOnly: 0, neither: 0 };
    for (const messageId of batches.flatMap(({ batch }) => [...batch.messageIds])) {
        counts.sent += 1;
        if (onOld.has(messageId)) {
            counts[onNew.has(messageId) ? 'both' : 'oldOnly'] += 1;
        }
        else {
            counts[onNew.has(messageId) ? 'newOnly' : 'neither'] += 1;
        }
    }
    return counts;
}

/**
 * The `ROUTE-DROP <sessionId> <cause> <site> <epochMs>` lines of every API process log of the run, by session and
 * then by `cause/site`. A process that was killed may have lost lines it had not yet written.
 */
async function readRouteDrops(trial: SessionOwnershipTrial): Promise<ReadonlyMap<string, Record<string, number>>> {
    await pauseFor(LOG_SETTLE_MS);
    const drops = new Map<string, Record<string, number>>();
    const logNames = (await readdir(trial.artifactDir)).filter((name) => name.startsWith('api-v1-server'));
    for (const logName of logNames) {
        const text = await readFile(`${trial.artifactDir}/${logName}`, 'utf8');
        for (const [, sessionId, cause, site] of text.matchAll(/ROUTE-DROP (\S+) (\S+) (\S+) \d+/g)) {
            const bySite = drops.get(sessionId!) ?? {};
            bySite[`${cause}/${site}`] = (bySite[`${cause}/${site}`] ?? 0) + 1;
            drops.set(sessionId!, bySite);
        }
    }
    return drops;
}

function sumDrops(drops: Record<string, number> | undefined): number {
    return Object.values(drops ?? {}).reduce((sum, count) => sum + count, 0);
}

async function writeLine(trial: SessionOwnershipTrial, line: Sample): Promise<void> {
    const text = JSON.stringify(line);
    console.log(text);
    await appendFile(`${trial.artifactDir}/route-rule-measure.jsonl`, `${text}\n`);
}

/** Minimum, median and maximum of the values that are numbers, and how many are not. */
function summarize(values: readonly (number | null)[]): Sample {
    const numbers = values.filter((value): value is number => value !== null).sort((left, right) => left - right);
    return {
        n: numbers.length,
        missing: values.length - numbers.length,
        min: numbers[0] ?? null,
        median: numbers[Math.floor(numbers.length / 2)] ?? null,
        max: numbers.at(-1) ?? null
    };
}

function sumCounts(counts: readonly SignalCounts[]): SignalCounts {
    return counts.reduce(
        (sum, each) => ({
            sent: sum.sent + each.sent,
            both: sum.both + each.both,
            oldOnly: sum.oldOnly + each.oldOnly,
            newOnly: sum.newOnly + each.newOnly,
            neither: sum.neither + each.neither
        }),
        { sent: 0, both: 0, oldOnly: 0, newOnly: 0, neither: 0 }
    );
}

/** Runs the body once per repeat; between two repeats the faulted processes are started afresh. */
async function repeat(
    trial: SessionOwnershipTrial,
    body: (repeatIndex: number) => Promise<void>
): Promise<readonly string[]> {
    for (let repeatIndex = 0; repeatIndex < REPEATS; repeatIndex += 1) {
        if (repeatIndex > 0) {
            await trial.faults.restore();
        }
        await body(repeatIndex);
    }
    return [];
}

function closeAll(sockets: readonly SessionOwnershipProofSocket[]): void {
    for (const socket of sockets) {
        socket.close();
    }
}

// ---------------------------------------------------------------------------------------------------------------
// measure-healthy | measure-frozen | measure-killed: how long the new connection takes to open (ported from #1229).
// ---------------------------------------------------------------------------------------------------------------

async function measureOpening(trial: SessionOwnershipTrial, fault: Fault): Promise<readonly string[]> {
    const sessions: ProofSession[] = [];
    const oldSockets: SessionOwnershipProofSocket[] = [];
    for (let index = 0; index < OPEN_SESSIONS; index += 1) {
        const session = await trial.login('alice', `m${index}`);
        sessions.push(session);
        oldSockets.push(await trial.openSocket(session, 'B'));
    }
    await pauseFor(PHASE_MS + 1_000);
    const faultAtEpochMs = await applyFault(trial, fault);
    const openMs: number[] = [];
    for (const session of sessions) {
        const startedAtEpochMs = Date.now();
        const socket = await trial.openSocket(session, 'C');
        const openedAtEpochMs = Date.now();
        openMs.push(openedAtEpochMs - startedAtEpochMs);
        // The line of the patch, kept: certainty is `ROUTE-HERE` in C's log minus the fault or minus `ROUTE-CLAIM`.
        console.log(
            `MEASURE ${fault} ${session.sessionId} ${faultAtEpochMs} ${startedAtEpochMs} ${openedAtEpochMs} ${socket.open}`
        );
        await pauseFor(100);
    }
    await pauseFor(fault === 'healthy' ? 3_000 : DELIVERY_LIMIT_MS - (Date.now() - faultAtEpochMs));
    for (const [index, socket] of oldSockets.entries()) {
        const close = socket.closes[0];
        await writeLine(trial, {
            measure: 'session',
            scenario: `measure-${fault}`,
            rule: RULE,
            sessionId: sessions[index]!.sessionId,
            faultAtEpochMs,
            newOpenMs: openMs[index]!,
            oldCloseAfterFaultMs: close === undefined ? null : close.closedAtEpochMs - faultAtEpochMs,
            oldClose: close === undefined ? 'open' : `${close.code} ${close.reason}`
        });
    }
    await writeLine(trial, {
        measure: 'summary',
        scenario: `measure-${fault}`,
        rule: RULE,
        sessions: sessions.length,
        newOpenMs: summarize(openMs)
    });
    return [];
}

/** Answers when the fault was applied; a healthy run answers now. */
async function applyFault(trial: SessionOwnershipTrial, fault: Fault): Promise<number> {
    if (fault === 'frozen') {
        await trial.faults.suspend('B');
    }
    if (fault === 'killed') {
        await trial.faults.crash('B');
    }
    return Date.now();
}

// ---------------------------------------------------------------------------------------------------------------
// delivery-healthy | delivery-frozen | delivery-killed: how long until a batch is whole on the new connection.
// ---------------------------------------------------------------------------------------------------------------

interface DeliverySession {
    readonly parties: SessionOwnershipTrial.Parties;
    readonly newSocket: SessionOwnershipProofSocket;
    readonly newOpenMs: number;
    readonly openedAtEpochMs: number;
    readonly batches: SentBatch[];
    wholeAtEpochMs: number | null;
}

/**
 * Sends a batch at once and then one every `RESEND_MS`, each under new message ids, until one is whole on the new
 * socket or `DELIVERY_LIMIT_MS` passed since the new socket opened. With the default 10 s between batches the time to
 * the first whole batch is known only to that step once the first batch was dropped.
 */
async function sendUntilWholeOnNew(session: DeliverySession): Promise<void> {
    const { parties, newSocket, openedAtEpochMs } = session;
    const limitAtEpochMs = openedAtEpochMs + DELIVERY_LIMIT_MS;
    while (session.wholeAtEpochMs === null && Date.now() < limitAtEpochMs && parties.sender.open) {
        const sent = sendBatch(parties.sender, parties.senderSession, parties.recipient);
        session.batches.push(sent);
        const nextAtEpochMs = Math.min(sent.sentAtEpochMs + RESEND_MS, limitAtEpochMs);
        const whole = await waitForOutcome(
            () => session.batches.some(({ batch }) => batch.isWholeOn(newSocket)),
            nextAtEpochMs - Date.now()
        );
        if (whole) {
            session.wholeAtEpochMs = Date.now();
        }
    }
}

async function measureDelivery(trial: SessionOwnershipTrial, fault: Fault, repeatIndex: number): Promise<void> {
    const scenario = `delivery-${fault}`;
    const allParties: SessionOwnershipTrial.Parties[] = [];
    for (let index = 0; index < SESSIONS; index += 1) {
        allParties.push(await trial.connectParties({ recipientOn: 'B', senderOn: 'A' }));
    }
    await pauseFor(PHASE_MS + 1_000);
    const faultAtEpochMs = await applyFault(trial, fault);
    const sessions: DeliverySession[] = [];
    const sending: Promise<void>[] = [];
    // Every session is moved at once after the fault: the wait for B ends by B's lease, not by each session's move.
    for (const parties of allParties) {
        const startedAtEpochMs = Date.now();
        const newSocket = await trial.openSocket(parties.recipient, 'C');
        const openedAtEpochMs = Date.now();
        const session: DeliverySession = {
            parties,
            newSocket,
            newOpenMs: openedAtEpochMs - startedAtEpochMs,
            openedAtEpochMs,
            batches: [],
            wholeAtEpochMs: null
        };
        sessions.push(session);
        sending.push(sendUntilWholeOnNew(session));
    }
    await Promise.all(sending);
    await pauseFor(QUIET_MS);
    const drops = await readRouteDrops(trial);
    const counts: SignalCounts[] = [];
    for (const session of sessions) {
        const { parties, newSocket, openedAtEpochMs } = session;
        const signals = countSignals(session.batches, parties.predecessor, newSocket);
        counts.push(signals);
        await writeLine(trial, {
            measure: 'session',
            scenario,
            rule: RULE,
            repeat: repeatIndex,
            sessionId: parties.recipient.sessionId,
            faultAtEpochMs,
            newOpenMs: session.newOpenMs,
            newOpenAfterFaultMs: openedAtEpochMs - faultAtEpochMs,
            firstWholeAfterNewOpenMs: session.wholeAtEpochMs === null ? null : session.wholeAtEpochMs - openedAtEpochMs,
            batchesSent: session.batches.length,
            oldSocketSignalFramesAfterNewOpen: countSignalFrames(parties.predecessor, openedAtEpochMs),
            oldSocketFramesAfterNewOpen: parties.predecessor.getFramesSince(openedAtEpochMs).length,
            signals,
            routeDrops: sumDrops(drops.get(parties.recipient.sessionId)),
            routeDropsByCauseAndSite: drops.get(parties.recipient.sessionId) ?? {}
        });
    }
    await writeLine(trial, {
        measure: 'summary',
        scenario,
        rule: RULE,
        repeat: repeatIndex,
        sessions: sessions.length,
        resendMs: RESEND_MS,
        limitMs: DELIVERY_LIMIT_MS,
        newOpenMs: summarize(sessions.map((session) => session.newOpenMs)),
        firstWholeAfterNewOpenMs: summarize(
            sessions.map((session) =>
                session.wholeAtEpochMs === null ? null : session.wholeAtEpochMs - session.openedAtEpochMs
            )
        ),
        oldSocketSignalFramesAfterNewOpen: sessions.reduce(
            (sum, session) => sum + countSignalFrames(session.parties.predecessor, session.openedAtEpochMs),
            0
        ),
        signals: sumCounts(counts),
        routeDrops: sessions.reduce((sum, session) => sum + sumDrops(drops.get(session.parties.recipient.sessionId)), 0)
    });
    closeAll(sessions.flatMap(({ parties, newSocket }) => [parties.predecessor, parties.sender, newSocket]));
}

// ---------------------------------------------------------------------------------------------------------------
// delivery-thawed: B is frozen for about two seconds while the session moves to C, then goes on.
// ---------------------------------------------------------------------------------------------------------------

interface ThawedSample {
    readonly closeAfterResumeMs: number | null;
    readonly oldSocketSignalFramesAfterResume: number;
    readonly whileFrozen: SignalCounts;
    readonly atResume: SignalCounts;
}

/**
 * One session at a time, each with a freeze of its own: old socket on B, B suspended, new socket on C, one batch from
 * A while B is frozen, B resumed `THAW_AFTER_MS` later and a second batch sent in the same turn. B, thawed within its
 * lease, has the claim and the first batch's notices waiting; what it does with them, and in which order, is counted.
 */
async function measureThawedSession(
    trial: SessionOwnershipTrial,
    repeatIndex: number,
    sessionIndex: number
): Promise<ThawedSample> {
    const parties = await trial.connectParties({ recipientOn: 'B', senderOn: 'A' });
    await pauseFor(500);
    await trial.faults.suspend('B');
    const suspendedAtEpochMs = Date.now();
    const newSocket = await trial.openSocket(parties.recipient, 'C');
    const openedAtEpochMs = Date.now();
    const whileFrozen = sendBatch(parties.sender, parties.senderSession, parties.recipient);
    await pauseFor(THAW_AFTER_MS);
    await trial.faults.resume('B');
    const resumedAtEpochMs = Date.now();
    const atResume = sendBatch(parties.sender, parties.senderSession, parties.recipient);
    await waitForOutcome(() => parties.predecessor.closes.length > 0, THAW_CLOSE_LIMIT_MS);
    await pauseFor(QUIET_MS);
    const close = parties.predecessor.closes[0];
    const sample: ThawedSample = {
        closeAfterResumeMs: close === undefined ? null : close.closedAtEpochMs - resumedAtEpochMs,
        oldSocketSignalFramesAfterResume: countSignalFrames(parties.predecessor, resumedAtEpochMs),
        whileFrozen: countSignals([whileFrozen], parties.predecessor, newSocket),
        atResume: countSignals([atResume], parties.predecessor, newSocket)
    };
    const drops = await readRouteDrops(trial);
    await writeLine(trial, {
        measure: 'session',
        scenario: 'delivery-thawed',
        rule: RULE,
        repeat: repeatIndex,
        session: sessionIndex,
        sessionId: parties.recipient.sessionId,
        frozenMs: resumedAtEpochMs - suspendedAtEpochMs,
        newOpenAfterSuspendMs: openedAtEpochMs - suspendedAtEpochMs,
        oldClose: close === undefined ? 'open' : `${close.code} ${close.reason}`,
        oldSocketFramesAfterResume: parties.predecessor.getFramesSince(resumedAtEpochMs).length,
        ...sample,
        routeDrops: sumDrops(drops.get(parties.recipient.sessionId)),
        routeDropsByCauseAndSite: drops.get(parties.recipient.sessionId) ?? {}
    });
    closeAll([parties.predecessor, parties.sender, newSocket]);
    return sample;
}

async function measureThawed(trial: SessionOwnershipTrial, repeatIndex: number): Promise<void> {
    const samples: ThawedSample[] = [];
    for (let sessionIndex = 0; sessionIndex < SESSIONS; sessionIndex += 1) {
        samples.push(await measureThawedSession(trial, repeatIndex, sessionIndex));
    }
    await writeLine(trial, {
        measure: 'summary',
        scenario: 'delivery-thawed',
        rule: RULE,
        repeat: repeatIndex,
        sessions: samples.length,
        thawAfterMs: THAW_AFTER_MS,
        closeAfterResumeMs: summarize(samples.map((sample) => sample.closeAfterResumeMs)),
        oldSocketSignalFramesAfterResume: samples.reduce(
            (sum, sample) => sum + sample.oldSocketSignalFramesAfterResume,
            0
        ),
        whileFrozen: sumCounts(samples.map((sample) => sample.whileFrozen)),
        atResume: sumCounts(samples.map((sample) => sample.atResume))
    });
}

// ---------------------------------------------------------------------------------------------------------------
// delivery-unheard: B never hears the claim, and a sender of its own writes to the socket it still counts as current.
// ---------------------------------------------------------------------------------------------------------------

interface UnheardSession {
    readonly parties: SessionOwnershipTrial.Parties;
    /** A second sender, connected to B itself. */
    readonly localSenderSession: ProofSession;
    readonly localSender: SessionOwnershipProofSocket;
    newSocket: SessionOwnershipProofSocket | null;
    openedAtEpochMs: number;
    /** Batches sent while B still held the old socket open, by the sender's process. */
    readonly beforeClose: { readonly A: SentBatch[]; readonly B: SentBatch[]; };
    /** Batches sent after B closed it, until one from each sender is whole on the new socket. */
    readonly afterClose: { readonly A: SentBatch[]; readonly B: SentBatch[]; };
    wholeAfterCloseAtEpochMs: { A: number | null; B: number | null; };
}

/**
 * As `lost-notices`: every notice to B is lost, RTC signal notices too, while its queries and lease renewals go on,
 * and the session moves to C. B closes the old socket only when its comparison with the database finds the newer
 * connection. Until then a batch a second leaves from A and from a sender on B itself. Then the batches go on until
 * one from each sender is whole on the new socket, which C can serve only once it stopped awaiting B.
 */
async function sendWhileUnheard(session: UnheardSession, newSocket: SessionOwnershipProofSocket): Promise<void> {
    const { parties, localSender, localSenderSession } = session;
    const oldSocket = parties.predecessor;
    const closeLimitAtEpochMs = Date.now() + UNHEARD_CLOSE_LIMIT_MS;
    while (oldSocket.closes.length === 0 && Date.now() < closeLimitAtEpochMs) {
        session.beforeClose.A.push(sendBatch(parties.sender, parties.senderSession, parties.recipient));
        session.beforeClose.B.push(sendBatch(localSender, localSenderSession, parties.recipient));
        await pauseFor(UNHEARD_BATCH_MS);
    }
    const recoveryLimitAtEpochMs = Date.now() + UNHEARD_RECOVERY_LIMIT_MS;
    const isWhole = (batches: readonly SentBatch[]) => batches.some(({ batch }) => batch.isWholeOn(newSocket));
    while (Date.now() < recoveryLimitAtEpochMs) {
        for (const [process, sender, senderSession] of [
            ['A', parties.sender, parties.senderSession],
            ['B', localSender, localSenderSession]
        ] as const) {
            if (session.wholeAfterCloseAtEpochMs[process] === null && sender.open) {
                session.afterClose[process].push(sendBatch(sender, senderSession, parties.recipient));
            }
        }
        // Each sender's first whole batch is dated when it is seen, not when both senders have one.
        await waitForOutcome(() => {
            for (const process of ['A', 'B'] as const) {
                if (session.wholeAfterCloseAtEpochMs[process] === null && isWhole(session.afterClose[process])) {
                    session.wholeAfterCloseAtEpochMs[process] = Date.now();
                }
            }
            return session.wholeAfterCloseAtEpochMs.A !== null && session.wholeAfterCloseAtEpochMs.B !== null;
        }, UNHEARD_BATCH_MS);
        if (session.wholeAfterCloseAtEpochMs.A !== null && session.wholeAfterCloseAtEpochMs.B !== null) {
            return;
        }
    }
}

async function measureUnheard(trial: SessionOwnershipTrial, repeatIndex: number): Promise<void> {
    await trial.faults.routeThroughDatabaseRelay('B');
    const sessions: UnheardSession[] = [];
    for (let index = 0; index < SESSIONS; index += 1) {
        const parties = await trial.connectParties({ recipientOn: 'B', senderOn: 'A' });
        const localSenderSession = await trial.login('bob', 'sender on B');
        sessions.push({
            parties,
            localSenderSession,
            localSender: await trial.openSocket(localSenderSession, 'B'),
            newSocket: null,
            openedAtEpochMs: 0,
            beforeClose: { A: [], B: [] },
            afterClose: { A: [], B: [] },
            wholeAfterCloseAtEpochMs: { A: null, B: null }
        });
    }
    await pauseFor(1_000);
    trial.faults.loseNotices();
    const sending: Promise<void>[] = [];
    for (const session of sessions) {
        const newSocket = await trial.openSocket(session.parties.recipient, 'C');
        session.newSocket = newSocket;
        session.openedAtEpochMs = Date.now();
        sending.push(sendWhileUnheard(session, newSocket));
    }
    await Promise.all(sending);
    await pauseFor(QUIET_MS);
    const drops = await readRouteDrops(trial);
    const totals = { A: [] as SignalCounts[], B: [] as SignalCounts[] };
    for (const session of sessions) {
        const { parties, openedAtEpochMs } = session;
        const newSocket = session.newSocket!;
        const close = parties.predecessor.closes[0];
        const beforeClose = {
            fromA: countSignals(session.beforeClose.A, parties.predecessor, newSocket),
            fromB: countSignals(session.beforeClose.B, parties.predecessor, newSocket)
        };
        totals.A.push(beforeClose.fromA);
        totals.B.push(beforeClose.fromB);
        const toRecoveryMs = (wholeAtEpochMs: number | null) =>
            wholeAtEpochMs === null || close === undefined ? null : wholeAtEpochMs - close.closedAtEpochMs;
        await writeLine(trial, {
            measure: 'session',
            scenario: 'delivery-unheard',
            rule: RULE,
            repeat: repeatIndex,
            sessionId: parties.recipient.sessionId,
            oldCloseAfterNewOpenMs: close === undefined ? null : close.closedAtEpochMs - openedAtEpochMs,
            oldClose: close === undefined ? 'open' : `${close.code} ${close.reason}`,
            // A batch that left as the old socket closed is counted before the close: it was sent while it was open.
            beforeOldClose: beforeClose,
            afterOldClose: {
                fromA: countSignals(session.afterClose.A, parties.predecessor, newSocket),
                fromB: countSignals(session.afterClose.B, parties.predecessor, newSocket),
                firstWholeFromAAfterCloseMs: toRecoveryMs(session.wholeAfterCloseAtEpochMs.A),
                firstWholeFromBAfterCloseMs: toRecoveryMs(session.wholeAfterCloseAtEpochMs.B)
            },
            routeDrops: sumDrops(drops.get(parties.recipient.sessionId)),
            routeDropsByCauseAndSite: drops.get(parties.recipient.sessionId) ?? {}
        });
    }
    const toCloseMs = (session: UnheardSession) => {
        const close = session.parties.predecessor.closes[0];
        return close === undefined ? null : close.closedAtEpochMs - session.openedAtEpochMs;
    };
    const toRecoveryMs = (session: UnheardSession, process: 'A' | 'B') => {
        const close = session.parties.predecessor.closes[0];
        const wholeAtEpochMs = session.wholeAfterCloseAtEpochMs[process];
        return close === undefined || wholeAtEpochMs === null ? null : wholeAtEpochMs - close.closedAtEpochMs;
    };
    await writeLine(trial, {
        measure: 'summary',
        scenario: 'delivery-unheard',
        rule: RULE,
        repeat: repeatIndex,
        sessions: sessions.length,
        batchMs: UNHEARD_BATCH_MS,
        oldCloseAfterNewOpenMs: summarize(sessions.map(toCloseMs)),
        beforeOldClose: { fromA: sumCounts(totals.A), fromB: sumCounts(totals.B) },
        firstWholeFromAAfterCloseMs: summarize(sessions.map((session) => toRecoveryMs(session, 'A'))),
        firstWholeFromBAfterCloseMs: summarize(sessions.map((session) => toRecoveryMs(session, 'B'))),
        routeDrops: sessions.reduce((sum, session) => sum + sumDrops(drops.get(session.parties.recipient.sessionId)), 0)
    });
    closeAll(sessions.flatMap((session) => [
        session.parties.predecessor,
        session.parties.sender,
        session.localSender,
        ...(session.newSocket === null ? [] : [session.newSocket])
    ]));
}

// ---------------------------------------------------------------------------------------------------------------
// delivery-expired: B is frozen past its lease and resumed, with a sender of its own waiting to be read.
// ---------------------------------------------------------------------------------------------------------------

/** How long past the loss bound the resume waits, as the proof's pause-past-expiry does. */
const EXPIRED_MARGIN_MS = 2_000;
const EXPIRED_CLOSE_LIMIT_MS = 10_000;

/** The moments a batch leaves, by the sender's process; a sender on frozen B is read by B only once it resumes. */
const EXPIRED_PHASES = [
    'fromA while frozen',
    'fromA after the lease lapsed',
    'fromB before the resume',
    'fromA at the resume',
    'fromB at the resume',
    'fromA after B closed',
    'fromB after B closed'
] as const;
type ExpiredPhase = typeof EXPIRED_PHASES[number];

interface ExpiredSession {
    readonly parties: SessionOwnershipTrial.Parties;
    readonly localSenderSession: ProofSession;
    readonly localSender: SessionOwnershipProofSocket;
    readonly newSocket: SessionOwnershipProofSocket;
    readonly batches: Map<ExpiredPhase, SentBatch>;
}

function sendExpiredBatch(session: ExpiredSession, phase: ExpiredPhase): void {
    const { parties, localSender, localSenderSession } = session;
    const [sender, senderSession] = phase.startsWith('fromA')
        ? [parties.sender, parties.senderSession]
        : [localSender, localSenderSession];
    // A sender whose socket its process already closed sends nothing: the phase is then absent, not lost.
    if (sender.open) {
        session.batches.set(phase, sendBatch(sender, senderSession, parties.recipient));
    }
}

/**
 * As the proof's pause-past-expiry, with every process running the queue workers: B is suspended holding each
 * session's old socket and a sender socket of its own, the sessions move to C, and B stays frozen until its lease is
 * provably lost. Batches leave from A while B is frozen and after the lapse; from the sender on B just before the
 * resume, where they wait in B's socket buffer and are the first thing resumed B reads; and from both at the resume
 * and once B closed the old socket. Resumed B's lease is not valid, so a rule that asks the view refuses there with
 * cause `own-lease`.
 */
async function measureExpired(trial: SessionOwnershipTrial, repeatIndex: number): Promise<void> {
    const prepared: Omit<ExpiredSession, 'newSocket' | 'batches'>[] = [];
    for (let index = 0; index < SESSIONS; index += 1) {
        const parties = await trial.connectParties({ recipientOn: 'B', senderOn: 'A' });
        const localSenderSession = await trial.login('bob', 'sender on B');
        prepared.push({ parties, localSenderSession, localSender: await trial.openSocket(localSenderSession, 'B') });
    }
    await pauseFor(PHASE_MS + 1_000);
    await trial.faults.suspend('B');
    const suspendedAtEpochMs = Date.now();
    const sessions: ExpiredSession[] = [];
    for (const each of prepared) {
        const newSocket = await trial.openSocket(each.parties.recipient, 'C');
        const session: ExpiredSession = { ...each, newSocket, batches: new Map() };
        sessions.push(session);
        sendExpiredBatch(session, 'fromA while frozen');
    }
    await pauseFor(suspendedAtEpochMs + trial.holderLossBoundMs + EXPIRED_MARGIN_MS - Date.now());
    for (const session of sessions) {
        sendExpiredBatch(session, 'fromA after the lease lapsed');
    }
    await pauseFor(QUIET_MS);
    const oldOpenAtResume = sessions.map((session) => session.parties.predecessor.open);
    for (const session of sessions) {
        sendExpiredBatch(session, 'fromB before the resume');
    }
    await pauseFor(200);
    const resumedAtEpochMs = Date.now();
    await trial.faults.resume('B');
    for (const session of sessions) {
        sendExpiredBatch(session, 'fromA at the resume');
        sendExpiredBatch(session, 'fromB at the resume');
    }
    await waitForOutcome(
        () => sessions.every((session) => session.parties.predecessor.closes.length > 0),
        EXPIRED_CLOSE_LIMIT_MS
    );
    for (const session of sessions) {
        sendExpiredBatch(session, 'fromA after B closed');
        sendExpiredBatch(session, 'fromB after B closed');
    }
    await pauseFor(QUIET_MS);
    const drops = await readRouteDrops(trial);
    const totals = new Map<ExpiredPhase, SignalCounts[]>();
    let signalsOnLeftConnection = 0;
    for (const [index, session] of sessions.entries()) {
        const { parties, newSocket } = session;
        const close = parties.predecessor.closes[0];
        const senderClose = session.localSender.closes[0];
        const byPhase: Record<string, SignalCounts> = {};
        for (const [phase, batch] of session.batches) {
            const counts = countSignals([batch], parties.predecessor, newSocket);
            byPhase[phase] = counts;
            totals.set(phase, [...totals.get(phase) ?? [], counts]);
            signalsOnLeftConnection += counts.both + counts.oldOnly;
        }
        await writeLine(trial, {
            measure: 'session',
            scenario: 'delivery-expired',
            rule: RULE,
            repeat: repeatIndex,
            sessionId: parties.recipient.sessionId,
            frozenMs: resumedAtEpochMs - suspendedAtEpochMs,
            oldSocketOpenAtResume: oldOpenAtResume[index]!,
            oldCloseAfterResumeMs: close === undefined ? null : close.closedAtEpochMs - resumedAtEpochMs,
            oldClose: close === undefined ? 'open' : `${close.code} ${close.reason}`,
            senderOnBCloseAfterResumeMs: senderClose === undefined
                ? null
                : senderClose.closedAtEpochMs - resumedAtEpochMs,
            oldSocketSignalFramesAfterResume: countSignalFrames(parties.predecessor, resumedAtEpochMs),
            oldSocketFramesAfterResume: parties.predecessor.getFramesSince(resumedAtEpochMs).length,
            signalsByPhase: byPhase,
            routeDrops: sumDrops(drops.get(parties.recipient.sessionId)),
            routeDropsByCauseAndSite: drops.get(parties.recipient.sessionId) ?? {}
        });
    }
    const closeMs = sessions.map(({ parties }) => {
        const close = parties.predecessor.closes[0];
        return close === undefined ? null : close.closedAtEpochMs - resumedAtEpochMs;
    });
    const allDrops: Record<string, number> = {};
    for (const session of sessions) {
        for (const [key, count] of Object.entries(drops.get(session.parties.recipient.sessionId) ?? {})) {
            allDrops[key] = (allDrops[key] ?? 0) + count;
        }
    }
    await writeLine(trial, {
        measure: 'summary',
        scenario: 'delivery-expired',
        rule: RULE,
        repeat: repeatIndex,
        sessions: sessions.length,
        frozenMs: resumedAtEpochMs - suspendedAtEpochMs,
        oldSocketsOpenAtResume: oldOpenAtResume.filter(Boolean).length,
        oldCloseAfterResumeMs: summarize(closeMs),
        oldSocketSignalFramesAfterResume: sessions.reduce(
            (sum, { parties }) => sum + countSignalFrames(parties.predecessor, resumedAtEpochMs),
            0
        ),
        signalsOnAConnectionThePlayerLeft: signalsOnLeftConnection,
        signalsByPhase: Object.fromEntries(
            EXPIRED_PHASES.map((phase) => [phase, sumCounts(totals.get(phase) ?? [])])
        ),
        routeDropsByCauseAndSite: allDrops
    });
    closeAll(sessions.flatMap((session) => [
        session.parties.predecessor,
        session.parties.sender,
        session.localSender,
        session.newSocket
    ]));
}

// ---------------------------------------------------------------------------------------------------------------
// unicast-healthy | unicast-frozen: the server's own unicast (the third write site) to a session that just moved.
// ---------------------------------------------------------------------------------------------------------------

/** How long a catch-up response has to arrive on the socket that asked. */
const UNICAST_REPLY_LIMIT_MS = 3_000;

/**
 * Asks the server for a CRDT catch-up of an empty document of the session's own principal. The server answers the
 * asking session with a live-only unicast of its own, which has no stored row: the one publication api-v1 makes
 * through the local-first unicast path. Answers the request id.
 */
function sendCatchUpRequest(
    socket: SessionOwnershipProofSocket,
    session: ProofSession,
    trial: SessionOwnershipTrial
): string {
    const requestId = `route-rule-${crypto.randomUUID()}`;
    const built = newALBroadcastMessage({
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
                documentId: `route-rule-${session.sessionId}`,
                principalId: session.clientId
            },
            replicaId: `route-rule-${session.sessionId}`,
            createdAtEpochMs: Date.now(),
            afterSequence: 0
        })
    });
    socket.send(toALOutboundMessage(built, normalizeALQosPolicy(built).effective));
    return requestId;
}

function countCatchUpResponses(socket: SessionOwnershipProofSocket, requestId: string): number {
    return socket.frames.filter((frame) =>
        frame.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID && frame.payload.resource.includes(requestId)
    ).length;
}

interface UnicastReply {
    readonly afterNewOpenMs: number;
    readonly replyMs: number | null;
    readonly onNew: number;
    readonly onOld: number;
}

/** One request on the new socket, sent `afterNewOpenMs` after it opened; the reply is awaited on that socket. */
async function askOnNewSocket(
    trial: SessionOwnershipTrial,
    session: ProofSession,
    sockets: { readonly oldSocket: SessionOwnershipProofSocket; readonly newSocket: SessionOwnershipProofSocket; },
    openedAtEpochMs: number
): Promise<{ readonly requestId: string; readonly read: () => UnicastReply; }> {
    const { oldSocket, newSocket } = sockets;
    const sentAtEpochMs = Date.now();
    const requestId = sendCatchUpRequest(newSocket, session, trial);
    const arrived = await waitForOutcome(() => countCatchUpResponses(newSocket, requestId) > 0, UNICAST_REPLY_LIMIT_MS);
    const replyMs = arrived ? Date.now() - sentAtEpochMs : null;
    return {
        requestId,
        read: () => ({
            afterNewOpenMs: sentAtEpochMs - openedAtEpochMs,
            replyMs,
            onNew: countCatchUpResponses(newSocket, requestId),
            onOld: countCatchUpResponses(oldSocket, requestId)
        })
    };
}

/**
 * Each session has its old socket on B and asks once there, as a control that the request is answered at all. Then B
 * is frozen or left running, the session opens on C and asks on the new socket at once, while C may still await B,
 * and again a second later. The reply is the server's own unicast, written by C to the socket that asked.
 */
async function measureUnicast(trial: SessionOwnershipTrial, fault: 'healthy' | 'frozen'): Promise<readonly string[]> {
    const scenario = `unicast-${fault}`;
    const sessions: { readonly session: ProofSession; readonly oldSocket: SessionOwnershipProofSocket; }[] = [];
    const controlRequestIds: string[] = [];
    for (let index = 0; index < SESSIONS; index += 1) {
        const session = await trial.login('alice', `u${index}`);
        const oldSocket = await trial.openSocket(session, 'B');
        sessions.push({ session, oldSocket });
        controlRequestIds.push(sendCatchUpRequest(oldSocket, session, trial));
    }
    await pauseFor(PHASE_MS + 1_500);
    const controlReplies = sessions.map(({ oldSocket }, index) =>
        countCatchUpResponses(oldSocket, controlRequestIds[index]!)
    );
    await applyFault(trial, fault);
    const samples: { readonly atOpen: () => UnicastReply; readonly later: () => UnicastReply; }[] = [];
    const newSockets: SessionOwnershipProofSocket[] = [];
    for (const { session, oldSocket } of sessions) {
        const newSocket = await trial.openSocket(session, 'C');
        const openedAtEpochMs = Date.now();
        newSockets.push(newSocket);
        const atOpen = await askOnNewSocket(trial, session, { oldSocket, newSocket }, openedAtEpochMs);
        await pauseFor(1_000);
        const later = await askOnNewSocket(trial, session, { oldSocket, newSocket }, openedAtEpochMs);
        samples.push({ atOpen: atOpen.read, later: later.read });
    }
    await pauseFor(QUIET_MS);
    const drops = await readRouteDrops(trial);
    const allDrops: Record<string, number> = {};
    for (const [index, { session, oldSocket }] of sessions.entries()) {
        const sessionDrops = drops.get(session.sessionId) ?? {};
        for (const [key, count] of Object.entries(sessionDrops)) {
            allDrops[key] = (allDrops[key] ?? 0) + count;
        }
        await writeLine(trial, {
            measure: 'session',
            scenario,
            rule: RULE,
            sessionId: session.sessionId,
            controlRepliesOnOldSocketBeforeTheMove: controlReplies[index]!,
            atOpen: samples[index]!.atOpen(),
            aSecondLater: samples[index]!.later(),
            requestsRefused: newSockets[index]!.getRefusedMessageIds().length + oldSocket.getRefusedMessageIds().length,
            routeDropsByCauseAndSite: sessionDrops
        });
    }
    const atOpen = samples.map((sample) => sample.atOpen());
    const later = samples.map((sample) => sample.later());
    const toTotals = (replies: readonly UnicastReply[]) => ({
        asked: replies.length,
        answeredOnNew: replies.filter((reply) => reply.onNew > 0).length,
        repliesOnNew: replies.reduce((sum, reply) => sum + reply.onNew, 0),
        repliesOnOld: replies.reduce((sum, reply) => sum + reply.onOld, 0),
        replyMs: summarize(replies.map((reply) => reply.replyMs)),
        askedAfterNewOpenMs: summarize(replies.map((reply) => reply.afterNewOpenMs))
    });
    await writeLine(trial, {
        measure: 'summary',
        scenario,
        rule: RULE,
        sessions: sessions.length,
        controlAnsweredOnOldSocket: controlReplies.filter((count) => count > 0).length,
        atOpen: toTotals(atOpen),
        aSecondLater: toTotals(later),
        routeDropsByCauseAndSite: allDrops
    });
    return [];
}

const FAULTS: readonly Fault[] = ['healthy', 'frozen', 'killed'];

/** Carried out only when named: `SESSION_OWNERSHIP_SCENARIOS=delivery-frozen`, for one. They judge nothing. */
export const MEASURE_SCENARIOS: readonly SessionOwnershipScenario[] = [
    ...FAULTS.map((fault) => ({
        name: `measure-${fault}`,
        property: `measurement: how long a session's new connection on C takes to open, B ${fault}`,
        waitsOutLossBound: fault !== 'healthy',
        prove: (trial: SessionOwnershipTrial) => measureOpening(trial, fault)
    })),
    ...FAULTS.map((fault) => ({
        name: `delivery-${fault}`,
        property: `measurement: how long until a batch is whole on a session's new connection on C, B ${fault}`,
        waitsOutLossBound: fault !== 'healthy',
        prove: (trial: SessionOwnershipTrial) =>
            repeat(trial, (repeatIndex) => measureDelivery(trial, fault, repeatIndex))
    })),
    {
        name: 'delivery-thawed',
        property: 'measurement: what frozen B does with a moved session once it goes on within its lease',
        waitsOutLossBound: false,
        prove: (trial) => repeat(trial, (repeatIndex) => measureThawed(trial, repeatIndex))
    },
    ...(['healthy', 'frozen'] as const).map((fault) => ({
        name: `unicast-${fault}`,
        property: `measurement: the server's own unicast to a session that just moved to C, B ${fault}`,
        waitsOutLossBound: false,
        prove: (trial: SessionOwnershipTrial) => measureUnicast(trial, fault)
    })),
    {
        name: 'delivery-expired',
        property: 'measurement: what B, frozen past its lease and resumed, does with a moved session and its own sender',
        waitsOutLossBound: true,
        prove: (trial) => repeat(trial, (repeatIndex) => measureExpired(trial, repeatIndex))
    },
    {
        name: 'delivery-unheard',
        property: 'measurement: where signals arrive while B, which never hears the claim, holds the old socket',
        waitsOutLossBound: false,
        prove: (trial) => repeat(trial, (repeatIndex) => measureUnheard(trial, repeatIndex))
    }
];
