import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * How each `command` of the bad phase of severe-environment runs ended, what its charged tries were charged for, and
 * where the missing receipt was when the sender gave up. It reads a run's file and the event journal beside it.
 * Usage: tsx read-command-ends.ts <recorder folder> <run file>...
 */
type Row = Record<string, any>;

interface Claim {
    readonly atMs: number;
    readonly endMs: number;
    readonly effectId: string;
    readonly completed: boolean;
}

interface Journal {
    readonly sessionByAgent: ReadonlyMap<string, string>;
    readonly traceByMessage: ReadonlyMap<string, string>;
    readonly claimsByMessage: ReadonlyMap<string, readonly Claim[]>;
    /** `<message>|<session>` to when the sender's page took that player's receipt in. */
    readonly receiptAdmitted: ReadonlyMap<string, number>;
    /** `<trace>|<session>` to when a frame of that player's receipt first reached the sender's page. */
    readonly receiptArrived: ReadonlyMap<string, number>;
    /** `<trace>|<session>` to when that player's page first handed the receipt to its channel. */
    readonly receiptLeft: ReadonlyMap<string, number>;
    readonly receiptRecordedBy: ReadonlySet<string>;
}

const MAX_ATTEMPTS = 3;
/** The outbound work is timed on the page's estimate of the server's clock, seen up to 156 ms from the arrivals' clock. */
const CLOCK_TOLERANCE_MS = 500;
/** The lane's page that plays each player begins its agent id so. */
const AGENT_PREFIXES: Readonly<Record<string, string>> = {
    publisher: 'alm-sender-',
    'joining-publisher': 'alm-receiver-',
    subscriber: 'alm-recipient-b-'
};
const [recorder, ...runFiles] = process.argv.slice(2);
if (recorder === undefined || runFiles.length === 0) {
    throw new Error('Usage: tsx read-command-ends.ts <recorder folder> <run file>...');
}
for (const runFile of runFiles) {
    const run = JSON.parse(readFileSync(runFile, 'utf8')) as Row;
    const journal = await readJournal(`${recorder}/runs/${run.runId}/events.jsonl`);
    console.log(JSON.stringify({ runId: run.runId, ...toEnds(run, journal) }));
}

async function readJournal(file: string): Promise<Journal> {
    const sessionByAgent = new Map<string, string>();
    const traceByMessage = new Map<string, string>();
    const claimsByMessage = new Map<string, Claim[]>();
    const receiptAdmitted = new Map<string, number>();
    const receiptArrived = new Map<string, number>();
    const receiptLeft = new Map<string, number>();
    const receiptRecordedBy = new Set<string>();
    const ackSender = new Map<string, string>();
    const keepFirst = (map: Map<string, number>, key: string, atMs: number) =>
        map.set(key, Math.min(map.get(key) ?? Infinity, atMs));
    for await (const line of createInterface({ input: createReadStream(file) })) {
        const row = JSON.parse(line) as Row;
        const topic = row.value?.topic as string | undefined;
        const data = row.value?.payload?.data as Row | undefined;
        if (topic === undefined || data === undefined) {
            continue;
        }
        if (topic.endsWith('messages.send_completed') && data.msgId !== undefined) {
            traceByMessage.set(data.msgId, data.traceId);
        }
        switch (data.kind) {
            case 'signal-transport':
                sessionByAgent.set(row.agentId, data.localSessionId);
                break;
            case 'effect-drain':
                for (const claim of topic.includes('outbound') ? data.claims as Row[] : []) {
                    const message = decodeURIComponent(String(claim.effectId).split(':')[1] ?? '');
                    const claims = claimsByMessage.get(message) ?? [];
                    claims.push({
                        atMs: claim.startedAtMs,
                        endMs: claim.startedAtMs + claim.durationMs,
                        effectId: claim.effectId,
                        completed: claim.outcome === 'completed'
                    });
                    claimsByMessage.set(message, claims);
                }
                break;
            case 'rtc-ack-submission':
                receiptRecordedBy.add(data.fromPeerId);
                if (data.status === 'sent') {
                    keepFirst(receiptLeft, `${data.traceId}|${data.fromPeerId}`, data.observedAtEpochMs);
                }
                break;
            case 'rtc-ack-ingress':
                ackSender.set(data.controlMsgId, data.fromPeerId);
                keepFirst(receiptArrived, `${data.traceId}|${data.fromPeerId}`, data.observedAtEpochMs);
                break;
            case 'control-admission':
                if (data.outcome === 'committed' && data.nackReason === undefined && ackSender.has(data.msgId)) {
                    keepFirst(receiptAdmitted, `${data.targetMsgId}|${ackSender.get(data.msgId)}`, row.atEpochMs);
                }
                break;
        }
    }
    return {
        sessionByAgent,
        traceByMessage,
        claimsByMessage,
        receiptAdmitted,
        receiptArrived,
        receiptLeft,
        receiptRecordedBy
    };
}

function toEnds(run: Row, journal: Journal): Row {
    const { record } = run;
    if (run.carrier !== 'rtc') {
        throw new Error(`${run.runId} is over ${run.carrier}; receipts that come by the server are not read here.`);
    }
    const bad = record.phases.bad;
    const sessionOf = (role: string): string => {
        const session = [...journal.sessionByAgent].find(([agent]) => agent.startsWith(AGENT_PREFIXES[role]!))?.[1];
        if (session === undefined) {
            throw new Error(`No page of ${run.runId} plays ${role}.`);
        }
        return session;
    };
    const counts: Record<string, number> = {};
    const add = (name: string, by = 1) => counts[name] = (counts[name] ?? 0) + by;
    const toldAfterMs: number[] = [];
    const trueLossToldAfterMs: number[] = [];
    const receiptAgeMs: number[] = [];
    const messages: Message[] = [];
    for (const stream of record.streams.filter((stream: Row) => stream.kind === 'command')) {
        const receivers = record.players.filter((player: Row) => player.playerId !== stream.sender);
        for (const offered of stream.offered) {
            if (offered.sentAtEpochMs < bad.startsAtEpochMs || offered.sentAtEpochMs >= bad.endsAtEpochMs) {
                continue;
            }
            add('commands');
            add('copies', receivers.length);
            if (offered.outcome.kind !== 'admitted') {
                add('commandsRefused');
                add('copiesMissed', receivers.length);
                continue;
            }
            const { messageId, deadlineAtEpochMs } = offered.outcome;
            messages.push({
                messageId,
                sender: stream.sender,
                sentAtMs: offered.sentAtEpochMs,
                deadlineAtMs: deadlineAtEpochMs,
                claims: (journal.claimsByMessage.get(messageId) ?? []).toSorted((a, b) => a.atMs - b.atMs),
                receivers: receivers.map((player: Row) => {
                    const session = sessionOf(player.playerId);
                    return {
                        session,
                        arrivedAtMs: player.arrivals.find((arrival: Row) => arrival.messageId === messageId)
                            ?.atEpochMs ?? Infinity,
                        confirmedAtMs: journal.receiptAdmitted.get(`${messageId}|${session}`) ?? Infinity
                    };
                })
            });
        }
    }
    const hopSessions = toHopSessions(messages);
    for (const message of messages) {
        const { messageId, sentAtMs, deadlineAtMs, receivers } = message;
        const trace = journal.traceByMessage.get(messageId);
        const lastArrivedAtMs = Math.max(...receivers.map(({ arrivedAtMs }) => arrivedAtMs));
        const inTime = receivers.filter(({ arrivedAtMs }) => arrivedAtMs <= deadlineAtMs).length;
        add('copiesMissed', receivers.length - inTime);
        add('copiesWithin5s', receivers.filter(({ arrivedAtMs }) => arrivedAtMs - sentAtMs <= 5000).length);
        const { word, atMs } = toWord(message);
        add(word);
        for (const receiver of receivers) {
            const came = journal.receiptArrived.get(`${trace}|${receiver.session}`);
            if (came !== undefined && receiver.arrivedAtMs < Infinity) {
                receiptAgeMs.push(came - receiver.arrivedAtMs);
            }
        }
        for (const kind of toCharges(message, word === 'failed' ? atMs : undefined, hopSessions)) {
            add('chargedTries');
            add(`charge:${kind}`);
        }
        if (word === 'acknowledged') {
            add('acknowledgedThoughMissed', inTime < receivers.length ? 1 : 0);
            continue;
        }
        toldAfterMs.push(atMs - sentAtMs);
        if (inTime < receivers.length) {
            add('toldTruly');
            trueLossToldAfterMs.push(atMs - sentAtMs);
            continue;
        }
        add('falseWord');
        add(lastArrivedAtMs <= atMs ? 'falseWord:everyoneHadIt' : 'falseWord:arrivedAfterTheWord');
        for (const { session, arrivedAtMs, confirmedAtMs } of receivers) {
            if (confirmedAtMs > atMs && arrivedAtMs <= atMs) {
                add(`receipt:${toReceiptPlace(journal, `${trace}|${session}`, session, atMs)}`);
            }
        }
    }
    return {
        counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
        toldAfterMs: toQuantiles(toldAfterMs),
        trueLossToldAfterMs: toQuantiles(trueLossToldAfterMs),
        receiptAgeMs: toQuantiles(receiptAgeMs)
    };
}

interface Message {
    readonly messageId: string;
    readonly sender: string;
    readonly sentAtMs: number;
    readonly deadlineAtMs: number;
    /** By their start. */
    readonly claims: readonly Claim[];
    readonly receivers: readonly Readonly<{ session: string; arrivedAtMs: number; confirmedAtMs: number; }>[];
}

/**
 * What the sender is told, and when. A receipt that every player confirmed by the deadline is `acknowledged`, unless its
 * timer ended the message before: the last timer past the last try that ran at its deadline, with nothing after it. A
 * way that waits at the last try leaves later timers of the same number, so only the last one can be the end, and a
 * receipt that still counted after it shows that it was none.
 */
function toWord({ claims, receivers, deadlineAtMs }: Message): Readonly<{ word: string; atMs: number; }> {
    const confirmedAtMs = Math.max(...receivers.map((receiver) => receiver.confirmedAtMs));
    if (confirmedAtMs <= deadlineAtMs) {
        return { word: 'acknowledged', atMs: confirmedAtMs };
    }
    const last = claims.findLast(({ effectId, completed }) =>
        completed && effectId.startsWith('ack-timeout:') && attemptOf(effectId) === MAX_ATTEMPTS + 1
    );
    // A wait plans a later timer, which the deadline lets lapse unclaimed when it is due past it.
    const isEnd = last !== undefined && last.atMs >= deadlineOf(last.effectId) &&
        !claims.some(({ effectId, atMs, completed }) =>
            effectId.startsWith('send:') && !completed && atMs > last.endMs
        );
    return isEnd ? { word: 'failed', atMs: last.endMs } : { word: 'expired', atMs: deadlineAtMs };
}

function toReceiptPlace(journal: Journal, key: string, session: string, atMs: number): string {
    if ((journal.receiptArrived.get(key) ?? Infinity) <= atMs) {
        return 'cameAndNotTaken';
    }
    if (!journal.receiptRecordedBy.has(session)) {
        return journal.receiptArrived.has(key) ? 'cameLater(leavingNotRecorded)' : 'neverCame(leavingNotRecorded)';
    }
    return (journal.receiptLeft.get(key) ?? Infinity) <= atMs ? 'underWay' : 'stillAtReceiver';
}

/**
 * Which player each copy of a first try is for: its place in the plan, which is the same for every message of a sender.
 * A place's copies left before every arrival at its player, so a player whose message arrived without that copy
 * having left is not its player, and a player found for one place is no other's. Undefined when this does not settle
 * every place, as on a network where every copy arrives at once; what the tries were charged for is then not said.
 */
function toHopSessions(messages: readonly Message[]): ReadonlyMap<string, string> | undefined {
    const sessions = new Map<string, string>();
    for (const [sender, sent] of Map.groupBy(messages, ({ sender }) => sender)) {
        const players = sent[0]!.receivers.map(({ session }) => session);
        const places = [...new Set(sent.flatMap(({ claims }) => firstCopies(claims).map(({ place }) => place)))];
        const candidates = places.map((place) => {
            const possible = players.filter((session) =>
                sent.every(({ claims, receivers }) => {
                    const copy = firstCopies(claims).find((candidate) => candidate.place === place);
                    const arrivedAtMs = receivers.find((receiver) => receiver.session === session)!.arrivedAtMs;
                    return copy === undefined || arrivedAtMs === Infinity ||
                        claims.some(({ effectId, completed, atMs }) =>
                            completed && effectId.startsWith('send:') && hopOf(effectId) === copy.hop &&
                            atMs <= arrivedAtMs + CLOCK_TOLERANCE_MS
                        );
                })
            );
            return { place, possible };
        });
        for (const { place, possible } of candidates.toSorted((a, b) => a.possible.length - b.possible.length)) {
            const free = possible.filter((session) =>
                !places.some((other) => sessions.get(`${sender}|${other}`) === session)
            );
            if (free.length !== 1) {
                return undefined;
            }
            sessions.set(`${sender}|${place}`, free[0]!);
        }
    }
    return sessions;
}

function firstCopies(claims: readonly Claim[]): readonly Readonly<{ place: string; hop: string; }>[] {
    return claims
        .filter(({ effectId }) => effectId.startsWith('send:') && effectId.split(':')[3] === 'initial')
        .map(({ effectId }) => ({ place: effectId.split(':')[4]!, hop: hopOf(effectId) }));
}

/**
 * One entry for each try charged: each repair hint a receipt's timer committed is one, and so is the end of the last try.
 * It says to how many of the players still owed a copy left since the charge before, and to how many one ever had.
 */
function toCharges(
    { sender, claims, receivers }: Message,
    failedAtMs: number | undefined,
    hopSessions: ReadonlyMap<string, string> | undefined
): readonly string[] {
    const hintIds = new Set(
        claims.map(({ effectId }) => effectId)
            .filter((effectId) => effectId.startsWith('repair-hint:') && effectId.split(':')[2] === 'ack-timeout')
    );
    const chargedAtMs = [...hintIds]
        .map((id) => Math.min(...claims.filter(({ effectId }) => effectId === id).map(({ atMs }) => atMs)))
        .concat(failedAtMs ?? [])
        .toSorted((a, b) => a - b);
    if (hopSessions === undefined) {
        return chargedAtMs.map(() => 'copiesNotSettled');
    }
    const hops = new Map(firstCopies(claims).map(({ place, hop }) => [hopSessions.get(`${sender}|${place}`)!, hop]));
    return chargedAtMs.map((atMs, index) => {
        const owed = receivers.filter(({ confirmedAtMs }) => confirmedAtMs > atMs)
            .map(({ session }) => hops.get(session));
        const countLeft = (sinceMs: number) =>
            owed.filter((hop) =>
                claims.some(({ effectId, completed, endMs }) =>
                    completed && effectId.startsWith('send:') && hopOf(effectId) === hop && endMs > sinceMs &&
                    endMs <= atMs
                )
            ).length;
        const toShare = (count: number) => count === 0 ? 'none' : count < owed.length ? 'some' : 'every';
        return owed.length === 0
            ? 'nobodyOwed'
            : `leftSinceLastChargeFor:${toShare(countLeft(chargedAtMs[index - 1] ?? 0))},everFor:${
                toShare(countLeft(0))
            }`;
    });
}

function attemptOf(effectId: string): number {
    return Number(effectId.split(':')[2]);
}

function deadlineOf(effectId: string): number {
    return Number(effectId.split(':')[3]);
}

/** A copy's fingerprint, which over a star of three is the same for every copy to one player. */
function hopOf(effectId: string): string {
    return effectId.split(':')[5]!;
}

function toQuantiles(values: readonly number[]): Row {
    const sorted = [...values].sort((a, b) => a - b);
    const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? null;
    return { count: sorted.length, lowest: at(0), median: at(0.5), p95: at(0.95), highest: at(1) };
}
