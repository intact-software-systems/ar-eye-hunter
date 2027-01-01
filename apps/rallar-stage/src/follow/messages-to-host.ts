import type { RallarTypedMessageChannel } from '@shared-web/browser/rallar.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { TimeSeededCounter } from '@shared/resilience/timing/time-seeded-counter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    decodeGuestMessage,
    resolveReceipt,
    type GuestMessage,
    type Question,
    type Vote
} from '../audience/guest-message.ts';
import type { Scene } from '../show/scene.ts';

/** How long one try has to reach the host's page before the phone sends the message again. */
const TRY_MS = 5_000;

export namespace MessagesToHost {
    /** What this phone said last, until the show no longer asks for it. */
    export interface Kept {
        /** Every choice in the last vote this guest took part in; the newest is last, and the host can have any of them. */
        readonly votes: readonly Vote[];
        readonly question: Question | undefined;
    }

    export interface Input {
        readonly channel: Pick<RallarTypedMessageChannel<GuestMessage>, 'sendWs'>;
        readonly roomId: string;
        changed(): void;
    }

    export interface Surroundings {
        readonly scene: Scene | undefined;
        /** The pages of the host that are in the room, as long as this page is there too; otherwise none. */
        readonly hostSessionIds: readonly string[];
    }
}

/**
 * A guest's vote and question, kept by this tab and sent to the host until the show says that the host has them. The
 * platform's own receipt would say only that the host's page got the message, not that the host keeps it.
 */
export class MessagesToHost {
    private readonly input: MessagesToHost.Input;
    private readonly timers = createDefaultTimers();
    private kept: MessagesToHost.Kept;
    private surroundings: MessagesToHost.Surroundings = { scene: undefined, hostSessionIds: [] };
    private lastTry: { readonly messageId: string; readonly atMs: number; } | undefined;
    private cancelNextTry = (): void => {};

    constructor(input: MessagesToHost.Input) {
        this.input = input;
        this.kept = readKept(input.roomId);
    }

    getKept(): MessagesToHost.Kept {
        return this.kept;
    }

    vote(pollId: number, choice: number): void {
        const earlier = this.kept.votes.filter((vote) => vote.pollId === pollId);
        if (earlier.at(-1)?.choice !== choice) {
            const vote: Vote = { kind: 'vote', ...this.createIdentity(), pollId, choice };
            this.keep({ ...this.kept, votes: [...earlier, vote] });
        }
    }

    ask(text: string): void {
        this.keep({ ...this.kept, question: { kind: 'question', ...this.createIdentity(), text } });
    }

    follow(surroundings: MessagesToHost.Surroundings): void {
        const { scene: before } = this.surroundings;
        const { scene: now } = surroundings;
        this.surroundings = surroundings;
        const { votes, question } = this.kept;
        const isVoteSettled = isSettled(votes.at(-1), before, now);
        const isQuestionSettled = isSettled(question, before, now);
        if (isVoteSettled || isQuestionSettled) {
            this.keep({ votes: isVoteSettled ? [] : votes, question: isQuestionSettled ? undefined : question });
            return;
        }
        this.sendMissing();
    }

    stop(): void {
        this.cancelNextTry();
    }

    /** The time of each message orders it also among the messages of this guest's other tabs. */
    private createIdentity(): Pick<GuestMessage, 'id' | 'order'> {
        const { votes, question } = this.kept;
        const orders = new TimeSeededCounter();
        orders.raiseTo(Math.max(votes.at(-1)?.order ?? 0, question?.order ?? 0));
        return { id: crypto.randomUUID(), order: orders.next() };
    }

    private keep(kept: MessagesToHost.Kept): void {
        this.kept = kept;
        writeKept(this.input.roomId, kept);
        this.sendMissing();
        this.input.changed();
    }

    private sendMissing(): void {
        this.cancelNextTry();
        const { scene, hostSessionIds } = this.surroundings;
        const missing = [this.kept.votes.at(-1), this.kept.question].find((message) =>
            message && scene && resolveReceipt(message, scene) === 'missing'
        );
        if (!missing || hostSessionIds.length === 0) {
            // Whoever comes back gets the message at once.
            this.lastTry = undefined;
            return;
        }
        const nowMs = this.timers.nowMs();
        if (this.lastTry?.messageId !== missing.id || nowMs - this.lastTry.atMs >= TRY_MS) {
            this.lastTry = { messageId: missing.id, atMs: nowMs };
            void this.send(missing, hostSessionIds);
        }
        this.cancelNextTry = this.timers.schedule(() => this.sendMissing(), this.lastTry.atMs + TRY_MS - nowMs);
    }

    private async send(message: GuestMessage, hostSessionIds: readonly string[]): Promise<void> {
        try {
            await this.input.channel.sendWs(message, { recipientPeerIds: hostSessionIds, ttlMs: TRY_MS });
        }
        catch (error) {
            console.warn('The message to the host waits for the next try:', toError(error).message);
        }
    }
}

/**
 * True when nothing more can come of a message: the host is done with it, or no longer has it. The host loses nothing
 * it had, so then a later one from another tab of this guest took its place.
 */
function isSettled(message: GuestMessage | undefined, before: Scene | undefined, now: Scene | undefined): boolean {
    if (!message || !now) {
        return false;
    }
    const receipt = resolveReceipt(message, now);
    return receipt === 'done' ||
        (receipt === 'missing' && before !== undefined && resolveReceipt(message, before) === 'has');
}

function toKeptKey(roomId: string): string {
    return 'rallar-stage.to-host.' + roomId;
}

/** A tab that keeps nothing still votes and asks; only a reload of it forgets what was said. */
function readKept(roomId: string): MessagesToHost.Kept {
    try {
        const messages: readonly (GuestMessage | undefined)[] = JSON.parse(
            sessionStorage.getItem(toKeptKey(roomId)) ?? '[]'
        ).map(decodeGuestMessage);
        return {
            votes: messages.filter((message) => message?.kind === 'vote'),
            question: messages.find((message) => message?.kind === 'question')
        };
    }
    catch {
        return { votes: [], question: undefined };
    }
}

function writeKept(roomId: string, { votes, question }: MessagesToHost.Kept): void {
    try {
        sessionStorage.setItem(toKeptKey(roomId), JSON.stringify(question ? [...votes, question] : votes));
    }
    catch (error) {
        console.warn('A reload of this page will forget the vote:', toError(error).message);
    }
}
