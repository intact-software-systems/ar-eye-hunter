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
    const bad = record.phases.bad;
    const sessionOf = (role: string) => {
        const session = [...journal.sessionByAgent].find(([agent]) => agent.startsWith(AGENT_PREFIXES[role]!))?.[1];
        if (session === undefined) {
            throw new Error(`No page of ${run.runId} plays ${role}.`);
        }
        return session;
    };
    const counts: Record<string, number> = {};
    const add = (name: string, by = 1) => counts[name] = (counts[name] ?? 0) + by;
    const endedAfterMs: number[] = [];
    const receiptAgeMs: number[] = [];
    for (const stream of record.streams.filter((stream: Row) => stream.kind === 'command')) {
        const receivers = record.players.filter((player: Row) => player.playerId !== stream.sender);
        for (const offered of stream.offered) {
            if (offered.sentAtEpochMs < bad.startsAtEpochMs || offered.sentAtEpochMs >= bad.endsAtEpochMs) {
                continue;
            }
            if (offered.outcome.kind !== 'admitted') {
                add('notAdmitted');
                continue;
            }
            const { messageId, deadlineAtEpochMs } = offered.outcome;
            const trace = journal.traceByMessage.get(messageId);
            const claims = [...(journal.claimsByMessage.get(messageId) ?? [])].sort((a, b) => a.atMs - b.atMs);
            const arrivals = receivers.map((player: Row) => ({
                session: sessionOf(player.playerId),
                atMs: player.arrivals.find((arrival: Row) => arrival.messageId === messageId)?.atEpochMs ?? Infinity
            }));
            const admittedAt = (session: string) => journal.receiptAdmitted.get(`${messageId}|${session}`) ?? Infinity;
            const completeAtMs = Math.max(...arrivals.map(({ session }: Row) => admittedAt(session)));
            const timeouts = claims.filter(({ effectId, completed }) =>
                completed && effectId.startsWith('ack-timeout:')
            );
            const charged = timeouts.filter((timeout) => isCharged(timeout, timeouts));
            const last = timeouts.find(({ effectId }) => attemptOf(effectId) === MAX_ATTEMPTS + 1);
            const exhausted = last !== undefined && completeAtMs > last.endMs &&
                last.atMs >= deadlineOf(last.effectId) &&
                !timeouts.some((later) => attemptOf(later.effectId) === MAX_ATTEMPTS + 1 && later.atMs > last.atMs);
            const everyoneHasIt = arrivals.every(({ atMs }: Row) => atMs < Infinity);
            add('commands');
            add('copies', arrivals.length);
            add('copiesNeverArrived', arrivals.filter(({ atMs }: Row) => atMs === Infinity).length);
            const word = completeAtMs < Infinity && !exhausted ? 'acknowledged' : exhausted ? 'failed' : 'expired';
            add(word);
            const toldAtMs = exhausted ? last.endMs : deadlineAtEpochMs;
            if (word !== 'acknowledged') {
                endedAfterMs.push(toldAtMs - offered.sentAtEpochMs);
                const hadIt = arrivals.every(({ atMs }: Row) => atMs <= toldAtMs);
                add(
                    hadIt
                        ? `${word}ThoughEveryoneHadIt`
                        : everyoneHasIt
                        ? `${word}AndArrivedLater`
                        : `${word}TrueLoss`
                );
                for (const { session, atMs } of arrivals) {
                    if (admittedAt(session) <= toldAtMs || atMs > toldAtMs) {
                        continue;
                    }
                    const key = `${trace}|${session}`;
                    const left = journal.receiptLeft.get(key) ?? Infinity;
                    const came = journal.receiptArrived.get(key) ?? Infinity;
                    add(
                        came <= toldAtMs
                            ? 'receipt:cameAndNotTaken'
                            : left <= toldAtMs
                            ? 'receipt:underWay'
                            : !journal.receiptRecordedBy.has(session)
                            ? came < Infinity
                                ? 'receipt:cameLater(leavingNotRecorded)'
                                : 'receipt:neverCame(leavingNotRecorded)'
                            : 'receipt:stillAtReceiver'
                    );
                }
            }
            for (const { session, atMs } of arrivals) {
                const came = journal.receiptArrived.get(`${trace}|${session}`);
                if (came !== undefined && atMs < Infinity) {
                    receiptAgeMs.push(came - atMs);
                }
            }
            add('chargedTries', charged.length + (exhausted ? 1 : 0));
            for (const timeout of [...charged, ...(exhausted ? [last] : [])]) {
                add(`charge:${toChargeKind(timeout, claims)}`);
            }
        }
    }
    return {
        counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
        endedAfterMs: toQuantiles(endedAfterMs),
        receiptAgeMs: toQuantiles(receiptAgeMs)
    };
}

function attemptOf(effectId: string): number {
    return Number(effectId.split(':')[2]);
}

function deadlineOf(effectId: string): number {
    return Number(effectId.split(':')[3]);
}

/** A deadline that was charged leaves a timeout of the next attempt. */
function isCharged(timeout: Claim, timeouts: readonly Claim[]): boolean {
    const attempt = attemptOf(timeout.effectId);
    return timeout.atMs >= deadlineOf(timeout.effectId) &&
        timeouts.some(({ effectId }) => attemptOf(effectId) === attempt + 1) &&
        !timeouts.some((later) => attemptOf(later.effectId) === attempt && later.atMs > timeout.atMs);
}

/**
 * The window a charge closes began with the attempt before it. A copy's fingerprint names its next hop, so the copies
 * of that attempt tell to how many hops one left in the window. A retry is planned for the hops still owed.
 */
function toChargeKind(timeout: Claim, claims: readonly Claim[]): string {
    const sends = claims.filter(({ effectId }) => effectId.startsWith('send:'));
    const nextHint = claims.find(({ effectId, atMs }) =>
        effectId.startsWith('repair-hint:') && effectId.split(':')[2] === 'ack-timeout' && atMs >= timeout.atMs
    );
    const owed = nextHint === undefined
        ? latestAttemptHops(sends.filter(({ atMs }) => atMs < timeout.atMs))
        : attemptHops(sends, encodeURIComponent(nextHint.effectId));
    const startsAtMs = Math.max(
        0,
        ...claims.filter(({ effectId, atMs }) =>
            effectId.startsWith('ack-timeout:') && atMs < timeout.atMs && atMs >= deadlineOf(effectId)
        ).map(({ atMs }) => atMs)
    );
    const countLeft = (sinceMs: number) =>
        owed.filter((hop) =>
            sends.some(({ effectId, completed, endMs }) =>
                completed && hopOf(effectId) === hop && endMs > sinceMs && endMs <= timeout.atMs
            )
        ).length;
    const toShare = (count: number) =>
        count === 0 ? 'noOwedHop' : count < owed.length ? 'someOwedHops' : 'everyOwedHop';
    return owed.length === 0
        ? 'unknown'
        : `copyLeftInWindowTo_${toShare(countLeft(startsAtMs))},everTo_${toShare(countLeft(0))}`;
}

function hopOf(effectId: string): string {
    return effectId.split(':')[5]!;
}

function attemptHops(sends: readonly Claim[], attempt: string): readonly string[] {
    return [
        ...new Set(sends.filter(({ effectId }) => effectId.split(':')[3] === attempt).map((s) => hopOf(s.effectId)))
    ];
}

function latestAttemptHops(sends: readonly Claim[]): readonly string[] {
    const firstOfAttempt = new Map<string, number>();
    for (const { effectId, atMs } of sends) {
        const attempt = effectId.split(':')[3]!;
        firstOfAttempt.set(attempt, Math.min(firstOfAttempt.get(attempt) ?? Infinity, atMs));
    }
    const latest = [...firstOfAttempt].sort((a, b) => b[1] - a[1])[0]?.[0];
    return latest === undefined ? [] : attemptHops(sends, latest);
}

function toQuantiles(values: readonly number[]): Row {
    const sorted = [...values].sort((a, b) => a - b);
    const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? null;
    return { count: sorted.length, lowest: at(0), median: at(0.5), p95: at(0.95), highest: at(1) };
}
