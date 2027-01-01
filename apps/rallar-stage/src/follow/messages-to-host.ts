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
        readonly vote: Vote | undefined;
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
    private readonly orders = new TimeSeededCounter();
    private kept: MessagesToHost.Kept;
    private surroundings: MessagesToHost.Surroundings = { scene: undefined, hostSessionIds: [] };
    private lastTry: { readonly messageId: string; readonly atMs: number; } | undefined;
    private cancelNextTry = (): void => {};

    constructor(input: MessagesToHost.Input) {
        this.input = input;
        this.kept = readKept(input.roomId);
        this.orders.raiseTo(Math.max(this.kept.vote?.order ?? 0, this.kept.question?.order ?? 0));
    }

    getKept(): MessagesToHost.Kept {
        return this.kept;
    }

    vote(pollId: number, choice: number): void {
        if (this.kept.vote?.pollId !== pollId || this.kept.vote.choice !== choice) {
            this.keep({ ...this.kept, vote: { kind: 'vote', ...this.createIdentity(), pollId, choice } });
        }
    }

    ask(text: string): void {
        this.keep({ ...this.kept, question: { kind: 'question', ...this.createIdentity(), text } });
    }

    follow(surroundings: MessagesToHost.Surroundings): void {
        this.surroundings = surroundings;
        this.sendMissing();
    }

    stop(): void {
        this.cancelNextTry();
    }

    private createIdentity(): Pick<GuestMessage, 'id' | 'order'> {
        return { id: crypto.randomUUID(), order: this.orders.next() };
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
        const missing = [this.kept.vote, this.kept.question].find((message) =>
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

function toKeptKey(roomId: string): string {
    return 'rallar-stage.to-host.' + roomId;
}

/** A tab that keeps nothing still votes and asks; only a reload of it forgets what was said. */
function readKept(roomId: string): MessagesToHost.Kept {
    try {
        const messages = JSON.parse(sessionStorage.getItem(toKeptKey(roomId)) ?? '[]').map(decodeGuestMessage);
        return {
            vote: messages.find((message: GuestMessage | undefined) => message?.kind === 'vote'),
            question: messages.find((message: GuestMessage | undefined) => message?.kind === 'question')
        };
    }
    catch {
        return { vote: undefined, question: undefined };
    }
}

function writeKept(roomId: string, { vote, question }: MessagesToHost.Kept): void {
    try {
        sessionStorage.setItem(toKeptKey(roomId), JSON.stringify([vote, question].filter((message) => message)));
    }
    catch (error) {
        console.warn('A reload of this page will forget the vote:', toError(error).message);
    }
}
