import type { RallarCrdtDocument } from '@shared-web/browser/rallar-crdt.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { AL_VOLATILE_SESSION_OWN_SHARE } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { SendBudget } from '../channels/send-budget.ts';
import { isRoomReachable } from '../connect-room.ts';
import type { Board } from '../room-document.ts';

/** A message with a full part of the drawing. */
const updateBytes = 13_500;
/** The part of the page's own bytes under way that the drawing may take. The rest is for heartbeats and frames. */
const drawingShare = .9;
/** Saving takes up to 4 s on a busy server. */
const resendAfterMs = 6000;
/** Over half a minute in all: a server that saves nothing for this long shares nothing with the guests either. */
const resendsAtMost = 5;
const checkMs = 100;

interface SentUpdate {
    readonly id?: string;
    readonly sentAtMs: number;
    readonly resends: number;
}

/** The host's updates to the shared drawing: each names the one before it, so guests need every one of them. */
export class BoardUpdates {
    private readonly document: RallarCrdtDocument<Board>;
    private readonly roomRef: GroupRef;
    private readonly timers: Timers;
    /** The room is closed or can no longer share the drawing. */
    private readonly stopped: () => boolean;
    private readonly budget: SendBudget;
    /** The update that has waited longest to be saved, and when it was last sent. */
    private oldest: SentUpdate = { sentAtMs: 0, resends: 0 };
    private watching = false;
    private unanswered = false;
    constructor(document: RallarCrdtDocument<Board>, roomRef: GroupRef, timers: Timers, stopped: () => boolean) {
        this.document = document;
        this.roomRef = roomRef;
        this.timers = timers;
        this.stopped = stopped;
        this.budget = new SendBudget(timers);
    }

    /** The server did not save an update, however often it was sent. */
    get gaveUp() {
        return this.unanswered;
    }

    /** Waits until the server has saved every update. False: it never will. */
    saved() {
        return this.waitUntil(() => this.unsaved === 0);
    }

    /** Waits until one more update can go out. False: it never can. */
    hasRoom() {
        // All that is unsaved must fit into one resend.
        return this.waitUntil(() => this.unsaved < SendBudget.atOnce && this.admits(1));
    }

    /** Whether one marker may go out beside the drawing. */
    admitsMarker() {
        return this.budget.takeSpare(this.unsaved);
    }

    /** Waits until one part of a guest's own edit can go out. */
    admitPart() {
        return this.waitUntil(() => this.budget.take(1));
    }

    async set(key: keyof Board, value: NonNullable<Board[keyof Board]>) {
        const operations = [{ kind: 'map.set', path: [], key, value }] as const;
        const result = await this.document.applyLocal({ kind: 'batch', operations });
        void this.watchUnsaved();
        return result;
    }

    private get unsaved() {
        return this.document.health().pendingUpdateCount;
    }

    private admits(updates: number) {
        return isRoomReachable(this.roomRef) && this.fitsUnderWay(updates) &&
            this.budget.take(updates);
    }

    /** The page refuses its own message once too much of what it sent in the last 30 s is under way. */
    private fitsUnderWay(updates: number) {
        const { own, limits } = rallar.messages.readUsage();
        return own.bytes + updates * updateBytes <= limits.maxBytes * AL_VOLATILE_SESSION_OWN_SHARE * drawingShare;
    }

    private async watchUnsaved() {
        if (this.watching) {
            return;
        }
        this.watching = true;
        while (this.unsaved && !this.stopped()) {
            await this.resendLost();
            await this.pause();
        }
        this.watching = false;
    }

    /** Sends the unsaved updates again once the oldest has waited too long. The server keeps one copy of each. */
    private async resendLost() {
        const now = this.timers.nowMs();
        const id = this.document.pendingUpdates()[0]?.updateId;
        if (!isRoomReachable(this.roomRef)) {
            // What went out before may be lost, and time out of reach says nothing about the server's saving.
            this.oldest = { id, sentAtMs: -Infinity, resends: 0 };
            return;
        }
        if (id !== this.oldest.id) {
            this.oldest = { id, sentAtMs: now, resends: 0 };
        }
        if (now - this.oldest.sentAtMs < resendAfterMs) {
            return;
        }
        if (this.oldest.resends === resendsAtMost) {
            this.unanswered = true;
            return;
        }
        if (this.admits(this.unsaved)) {
            this.oldest = { id, sentAtMs: now, resends: this.oldest.resends + 1 };
            // The updates still wait to be saved if this fails, so a later attempt sends them.
            await this.document.sync({ reason: 'fjordfall-resend' }).catch(() => {});
        }
    }

    private async waitUntil(ready: () => boolean) {
        while (!this.stopped()) {
            if (ready()) {
                return true;
            }
            await this.pause();
        }
        return false;
    }

    private pause() {
        return new Promise<void>((resolve) => {
            this.timers.schedule(resolve, checkMs);
        });
    }
}
