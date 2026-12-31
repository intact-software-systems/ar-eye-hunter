import type { MessageHistory, RecipientHistory, SenderHistory } from './compute-message-histories.ts';

export type WaitRuleName = 'today' | 'F' | 'W' | 'WH';
/**
 * Which confirmations needed a resend of the recorded run. `arrival`: those of a player whom a resend brought the message.
 * `every-later`: all that came after a resend, the most that can be said for the resends.
 */
export type ResendReading = 'arrival' | 'every-later';

export interface ReplayedMessage {
    readonly message: MessageHistory;
    /** The longest learned wait among the players it names, at the send. */
    readonly learnedWaitMs: number;
    readonly resends: number;
    /** When RTC would end for it if nobody else confirmed. */
    readonly rtcEndsAfterMs: number;
    readonly isHandedOver: boolean;
}

const START_MS = 2_000;
const LEAST_MS = 2_000;
const LONGEST_MS = 8_000;
const HALF_LIFE_MS = 15_000;
const MAX_RESENDS = 3;

interface WaitRule {
    readonly learns: boolean;
    readonly maxResends: number;
    readonly toRtcEndMs: (learnedWaitMs: number) => number;
}

const RULES: Readonly<Record<WaitRuleName, WaitRule>> = {
    today: { learns: false, maxResends: MAX_RESENDS, toRtcEndMs: () => LONGEST_MS },
    F: { learns: false, maxResends: 0, toRtcEndMs: () => START_MS },
    W: { learns: true, maxResends: MAX_RESENDS, toRtcEndMs: () => LONGEST_MS },
    WH: {
        learns: true,
        maxResends: MAX_RESENDS,
        toRtcEndMs: (learnedWaitMs) => Math.min(LONGEST_MS, Math.max(LEAST_MS, 4 * learnedWaitMs))
    }
};

interface LearnedWait {
    meanMs: number | undefined;
    variationMs: number;
    waitMs: number;
}

/** What one rule would have done with a page's own messages, in the order of time. */
export function replayWaitRule(
    { messages }: SenderHistory,
    ruleName: WaitRuleName,
    reading: ResendReading
): readonly ReplayedMessage[] {
    const replay = new SenderReplay(RULES[ruleName], reading);
    // What went to the server for another reason, as a missing route, never came to the end of a wait.
    return replay.run(
        messages.filter(({ firstLeftAfterMs, handedOver }) =>
            firstLeftAfterMs !== undefined && (handedOver === undefined || handedOver.reason === 'receipt-exhausted')
        )
    );
}

class SenderReplay {
    private readonly rule: WaitRule;
    private readonly reading: ResendReading;
    private readonly learned = new Map<string, LearnedWait>();
    private readonly agenda: { readonly atMs: number; readonly run: () => void; }[] = [];

    constructor(rule: WaitRule, reading: ResendReading) {
        this.rule = rule;
        this.reading = reading;
    }

    run(messages: readonly MessageHistory[]): readonly ReplayedMessage[] {
        const results: (() => ReplayedMessage)[] = [];
        for (const message of messages) {
            this.schedule(message.sentAtMs, () => results.push(this.startMessage(message)));
        }
        while (this.agenda.length > 0) {
            this.agenda.shift()!.run();
        }
        return results.map((toResult) => toResult());
    }

    private startMessage(message: MessageHistory): () => ReplayedMessage {
        const { maxResends } = this.rule;
        const learnedWaitMs = this.resolveLearnedWaitMs(message.recipients);
        const firstWaitMs = this.rule.learns ? Math.max(LEAST_MS, learnedWaitMs) : START_MS;
        const rtcEndMs = this.rule.toRtcEndMs(learnedWaitMs);
        const startMs = message.firstLeftAfterMs!;
        const owed = new Set(message.recipients);
        let tries = 0;
        let resends = 0;
        let isHandedOver = false;
        const isOpen = () => owed.size > 0 && !isHandedOver;
        const schedule = (afterMs: number, run: () => void) => {
            if (afterMs < message.senderLeftAfterMs) {
                this.schedule(message.sentAtMs + afterMs, () => isOpen() && run());
            }
        };
        const confirm = (recipient: RecipientHistory) => {
            if (this.rule.learns && resends === 0 && message.repairedAfterMs.length === 0) {
                this.acceptSample(recipient.sessionId, recipient.confirmedAfterMs! - startMs);
            }
            owed.delete(recipient);
        };
        const waitThenResend = (fromMs: number, windowMs: number) => {
            const dueMs = fromMs + windowMs;
            if (dueMs >= rtcEndMs || tries >= maxResends) {
                return;
            }
            schedule(startMs + dueMs, () => {
                tries += 1;
                // A player who left is in no layout any more: the try is charged, and no copy is written for them.
                const present = toPresent(owed, startMs + dueMs);
                resends += Number(present.length > 0);
                this.acceptMiss(present, windowMs);
                for (const recipient of owed) {
                    const afterMs = this.toConfirmedAfterMs(message, recipient, startMs + dueMs);
                    if (afterMs !== undefined) {
                        schedule(afterMs, () => confirm(recipient));
                    }
                }
                waitThenResend(dueMs, this.rule.learns ? 2 * windowMs : windowMs);
            });
        };
        for (const recipient of message.recipients) {
            if (recipient.confirmedAfterMs !== undefined && this.resolveNeededTry(message, recipient) === 0) {
                schedule(recipient.confirmedAfterMs, () => confirm(recipient));
            }
            else if (recipient.confirmedAfterMs === undefined && message.completeAfterMs !== undefined) {
                // Gone before confirming: the sender no longer waited for them from then on.
                schedule(message.completeAfterMs, () => owed.delete(recipient));
            }
        }
        waitThenResend(0, firstWaitMs);
        schedule(startMs + rtcEndMs, () => {
            isHandedOver = true;
            this.acceptMiss(toPresent(owed, startMs + rtcEndMs), firstWaitMs);
        });
        return () => ({ message, learnedWaitMs, resends, rtcEndsAfterMs: startMs + rtcEndMs, isHandedOver });
    }

    /**
     * A confirmation that needed the nth resend of the recorded run comes as long after the first replayed resend that is
     * no earlier than it; undefined while there is none.
     */
    private toConfirmedAfterMs(
        message: MessageHistory,
        recipient: RecipientHistory,
        resentAfterMs: number
    ): number | undefined {
        const neededTry = this.resolveNeededTry(message, recipient);
        const recordedAfterMs = message.resends.find(({ number }) => number === neededTry)?.afterMs;
        // A few milliseconds: a due time is met by the page's next turn, and the replay meets it at once.
        return recordedAfterMs === undefined || recipient.confirmedAfterMs === undefined ||
                resentAfterMs < recordedAfterMs - 200
            ? undefined
            : resentAfterMs + recipient.confirmedAfterMs - recordedAfterMs;
    }

    private resolveNeededTry({ resends }: MessageHistory, recipient: RecipientHistory): number {
        const { arrival, confirmedAfterMs } = recipient;
        const lastBefore = resends.findLast(({ afterMs }) => afterMs < confirmedAfterMs!)?.number ?? 0;
        return this.reading === 'every-later' || typeof arrival?.broughtBy !== 'number'
            ? lastBefore
            : Math.min(arrival.broughtBy, lastBefore);
    }

    /** A player without a sample or a miss counts as the longest of the others, or as today's wait without any. */
    private resolveLearnedWaitMs(recipients: readonly RecipientHistory[]): number {
        const known = recipients.flatMap(({ sessionId }) => this.learned.get(sessionId)?.waitMs ?? []);
        return Math.min(HALF_LIFE_MS, known.length === 0 ? START_MS : Math.max(...known));
    }

    private acceptMiss(owed: readonly RecipientHistory[], waitedMs: number): void {
        if (!this.rule.learns) {
            return;
        }
        for (const { sessionId } of owed) {
            const learned = this.learned.get(sessionId) ?? { meanMs: undefined, variationMs: 0, waitMs: 0 };
            learned.waitMs = Math.max(learned.waitMs, Math.min(LONGEST_MS, 2 * waitedMs));
            this.learned.set(sessionId, learned);
        }
    }

    private acceptSample(sessionId: string, roundTripMs: number): void {
        const previous = this.learned.get(sessionId);
        const meanMs = previous?.meanMs === undefined ? roundTripMs : previous.meanMs * 7 / 8 + roundTripMs / 8;
        const variationMs = previous?.meanMs === undefined
            ? roundTripMs / 2
            : previous.variationMs * 3 / 4 + Math.abs(previous.meanMs - roundTripMs) / 4;
        this.learned.set(sessionId, {
            meanMs,
            variationMs,
            waitMs: Math.min(LONGEST_MS, meanMs + 4 * variationMs)
        });
    }

    private schedule(atMs: number, run: () => void): void {
        const index = this.agenda.findIndex((entry) => entry.atMs > atMs);
        this.agenda.splice(index === -1 ? this.agenda.length : index, 0, { atMs, run });
    }
}

function toPresent(owed: ReadonlySet<RecipientHistory>, afterMs: number): readonly RecipientHistory[] {
    return [...owed].filter(({ leftAfterMs }) => leftAfterMs > afterMs);
}
