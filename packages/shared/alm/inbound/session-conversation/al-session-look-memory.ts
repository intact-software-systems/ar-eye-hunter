import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';
import type { ALSessionConversationChange, ALSessionConversationStore } from './al-session-conversation-read.ts';
import type { ALSessionConversation } from './al-session-conversation.ts';
import { computeALSessionLookAtMs, type ALSessionDueStep } from './compute-al-session-conversation.ts';

/** How often a lane that is not told of every commit on its store (`listsEveryRound`) lists its conversations again. */
export const AL_SESSION_CONVERSATION_LIST_INTERVAL_MS = 3_000;
/** How long a lane waits to look again at a conversation whose look failed or lost twice, or to list after a failed list. */
export const AL_SESSION_LOOK_RETRY_MS = 1_000;

export namespace ALSessionLookMemory {
    export interface Dependencies {
        readonly admissionStore: Pick<ALSessionConversationStore, 'listConversations'>;
        /** The carrier of the lane that remembers: only its own gaps ask. */
        readonly carrier: ALDeliveryCarrier;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly workerId: string;
        /** Whether a runtime that tells the lane nothing may commit to its store, so it lists every round. */
        readonly listsEveryRound: () => boolean;
    }

    /**
     * When a lane next looks at a conversation, and the copy whose rows the look's guard reads: its lowest gap's, else
     * its first notice's or first stored copy's. A conversation whose notices wait for a delivery is looked at when one
     * completes (`atMs` infinite), or at the next list.
     */
    export interface Look {
        readonly atMs: number;
        readonly message: ALInboundMessageReference;
        /** Whether the record holds notices: a delivery on its track may let them be told. */
        readonly tells: boolean;
        /** The look before this one lost its commit: a second loss waits `AL_SESSION_LOOK_RETRY_MS`. */
        readonly lostCommit: boolean;
        /** The lane set this time itself, after a failure, a block or a lost commit, not from the record alone. */
        readonly waits: boolean;
    }

    /** The newest change the lane was told of a track's record, and when, by the lane's count of changes told. */
    export interface Told {
        readonly commitNumber: number;
        readonly toldAt: number;
    }
}

/**
 * One lane's memory of when to look at each of its session's conversations. It follows each record a commit on its
 * store writes, by any lane of the page, and is replaced by a list of every record: at the first probe, after another
 * tab's commit is announced, and once the clock moved back past it. An idle lane reads nothing. Only where another tab
 * may own the work and announce nothing (`listsEveryRound`) does it list again every
 * `AL_SESSION_CONVERSATION_LIST_INTERVAL_MS`, so a memory that is wrong costs at most that. A list that fails keeps the
 * memory and lists again after a second.
 *
 * A change older than one the lane was told of the same track (`ALSessionConversationChange.commitNumber`) is ignored,
 * however late it is told, and a read or list of a track does not replace what a change told during it: every commit
 * of the page is told, so the memory ends at each record's newest commit.
 */
export class ALSessionLookMemory {
    private readonly dependencies: ALSessionLookMemory.Dependencies;
    private readonly looks = new LatestRepository<string, ALSessionLookMemory.Look>();
    /** The newest change told of each track since the list that last held or dropped it. */
    private readonly told = new LatestRepository<string, ALSessionLookMemory.Told>();
    /** How many changes the lane applied: a read or list started at a count keeps a track told of since. */
    private toldCount = 0;
    /** When the lane lists next; `undefined` lists at the next probe. */
    private nextListAtMs: number | undefined;
    private listedAtMs = Number.NEGATIVE_INFINITY;
    /** The list being read, which every probe and look waits for rather than start another. */
    private listing: Promise<number> | undefined;
    private forgottenWhileListing = false;
    /** The tracks the last list left out because their records do not decode, until the look takes them. */
    private unreadableTrackKeys: readonly string[] = [];

    constructor(dependencies: ALSessionLookMemory.Dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * The earliest look this lane remembers, or its next list; now while a record the list could not read waits; none
     * while nothing waits for a look and no list is due.
     */
    async readNextLookAtMs(nowMs: number): Promise<number | undefined> {
        const nextListAtMs = await this.listWhenDue(nowMs);
        const unreadableAtMs = this.unreadableTrackKeys.length > 0 ? nowMs : Number.POSITIVE_INFINITY;
        const atMs = Math.min(nextListAtMs, unreadableAtMs, ...this.looks.readAllValues().map((look) => look.atMs));
        return Number.isFinite(atMs) ? atMs : undefined;
    }

    /** The conversations due at `nowMs`, by track, after a list if one is due. */
    async readDueLooks(nowMs: number): Promise<readonly (readonly [string, ALSessionLookMemory.Look])[]> {
        await this.listWhenDue(nowMs);
        return [...this.looks.entriesView()].flatMap(([trackKey, value]) => {
            const look = value.read();
            return look !== undefined && look.atMs <= nowMs ? [[trackKey, look] as const] : [];
        });
    }

    /** Another tab committed: the next probe lists every record again. */
    forget(): void {
        this.nextListAtMs = undefined;
        this.forgottenWhileListing = this.listing !== undefined;
    }

    /**
     * A commit on the lane's store, by any lane of the page: the next look at each record it wrote, after any wait, and
     * none at each it removed. A change older than one told of the same track is ignored. The commit ends a run of lost
     * commits: the next loss looks again at once.
     */
    rememberChange(change: ALSessionConversationChange, nowMs: number): void {
        for (const { trackKey, conversation } of change.written) {
            if (this.tellNewer(trackKey, change.commitNumber)) {
                const waiting = this.looks.read(trackKey);
                this.rememberListed(trackKey, conversation, waiting && { ...waiting, lostCommit: false }, nowMs);
            }
        }
        for (const trackKey of change.removedTrackKeys) {
            if (this.tellNewer(trackKey, change.commitNumber)) {
                this.looks.delete(trackKey);
            }
        }
    }

    /** The count of changes told so far: a read started now passes it to what it remembers. */
    getToldCount(): number {
        return this.toldCount;
    }

    /**
     * The next look a look's step set, which waits when the step was blocked, or the end of another lane's claim on its
     * notices, `tellAtMs`, if earlier. A change told while the record was read (after `readAtCount`) keeps its look.
     */
    rememberStep(
        trackKey: string,
        read: Readonly<{ conversation: ALSessionConversation; readAtCount: number; }>,
        step: Pick<ALSessionDueStep, 'nextLookAtMs' | 'blocked'>,
        tellAtMs: number | undefined
    ): void {
        if (this.wasToldSince(trackKey, read.readAtCount)) {
            return;
        }
        this.rememberAt(trackKey, read.conversation, {
            atMs: toEarlierAtMs(step.nextLookAtMs, tellAtMs),
            waits: step.blocked
        });
    }

    /** A delivery on the track completed: a conversation with notices is looked at now. */
    rememberDelivered(trackKey: string, nowMs: number): void {
        const look = this.looks.read(trackKey);
        if (look !== undefined && look.tells && look.atMs > nowMs) {
            this.looks.set(trackKey, { ...look, atMs: nowMs, waits: false });
        }
    }

    /** A completion stored a notice of `message` on the track: the record is looked at now, which tells it. */
    rememberNotice(trackKey: string, message: ALInboundMessageReference, nowMs: number): void {
        const look = this.looks.read(trackKey);
        if (look === undefined || look.atMs > nowMs) {
            this.looks.set(trackKey, {
                atMs: nowMs,
                message: look?.message ?? message,
                tells: true,
                lostCommit: look?.lostCommit ?? false,
                waits: false
            });
        }
    }

    /** A look that lost its commit looks again at once the first time, then after a second. */
    rememberLostCommit(trackKey: string, look: ALSessionLookMemory.Look, nowMs: number): void {
        const atMs = look.lostCommit ? nowMs + AL_SESSION_LOOK_RETRY_MS : nowMs;
        this.looks.set(trackKey, { ...look, atMs, lostCommit: true, waits: true });
    }

    /** A look that failed is reported and looks again after a second. */
    rememberFailure(trackKey: string, look: ALSessionLookMemory.Look, error: Error, nowMs: number): void {
        this.report('look', trackKey, error);
        this.looks.set(trackKey, { ...look, atMs: nowMs + AL_SESSION_LOOK_RETRY_MS, waits: true });
    }

    /** The tracks whose records the last list could not read, for the look to drop. */
    getUnreadableTrackKeys(): readonly string[] {
        return this.unreadableTrackKeys;
    }

    /** The look dropped each record the last list could not read: the next list finds any it could not drop. */
    forgetUnreadableTrackKeys(): void {
        this.unreadableTrackKeys = [];
    }

    /** A step the look took outside any one look failed: reported, as a look's own failure is. */
    reportFailure(trackKey: string, error: Error): void {
        this.report('look', trackKey, error);
    }

    /** A read started at `readAtCount` found no record of the track: its look ends, unless a change told since. */
    forgetLook(trackKey: string, readAtCount: number): void {
        if (!this.wasToldSince(trackKey, readAtCount)) {
            this.looks.delete(trackKey);
        }
    }

    /** When the lane lists next, after listing now if that is due, or once the list being read is. */
    private async listWhenDue(nowMs: number): Promise<number> {
        if (this.listing !== undefined) {
            return await this.listing;
        }
        if (this.nextListAtMs !== undefined && nowMs < this.nextListAtMs && nowMs >= this.listedAtMs) {
            return this.nextListAtMs;
        }
        this.listing = this.list(nowMs);
        try {
            return await this.listing;
        }
        finally {
            this.listing = undefined;
        }
    }

    /**
     * Replaces the memory by one list of every record, but for a track told of while the list was read, whose told
     * record stays; another tab's commit meanwhile lists again at the next probe.
     */
    private async list(nowMs: number): Promise<number> {
        this.listedAtMs = nowMs;
        this.forgottenWhileListing = false;
        const listedAtCount = this.toldCount;
        try {
            const listed = await this.dependencies.admissionStore.listConversations(nowMs);
            const listedKeys = new Set(listed.conversations.map((listing) => listing.trackKey));
            for (const [trackKey] of [...this.looks.entriesView(), ...this.told.entriesView()]) {
                if (!listedKeys.has(trackKey) && !this.wasToldSince(trackKey, listedAtCount)) {
                    this.looks.delete(trackKey);
                    this.told.delete(trackKey);
                }
            }
            for (const { trackKey, conversation } of listed.conversations) {
                if (!this.wasToldSince(trackKey, listedAtCount)) {
                    this.rememberListed(trackKey, conversation, this.looks.read(trackKey), nowMs);
                }
            }
            for (const refused of listed.refused) {
                this.report('listed-row', refused.trackKey, refused.error);
            }
            this.unreadableTrackKeys = listed.refused.map((refused) => refused.trackKey);
            this.nextListAtMs = this.forgottenWhileListing ? undefined : this.computeNextListAtMs(nowMs);
        }
        catch (error) {
            this.report('list', null, toError(error));
            this.nextListAtMs = nowMs + AL_SESSION_LOOK_RETRY_MS;
        }
        return this.nextListAtMs ?? nowMs;
    }

    private computeNextListAtMs(nowMs: number): number {
        return this.dependencies.listsEveryRound()
            ? nowMs + AL_SESSION_CONVERSATION_LIST_INTERVAL_MS
            : Number.POSITIVE_INFINITY;
    }

    /** Whether `commitNumber` is newer than every change told of the track: if so, it is told now. */
    private tellNewer(trackKey: string, commitNumber: number): boolean {
        const told = this.told.read(trackKey);
        if (told !== undefined && told.commitNumber >= commitNumber) {
            return false;
        }
        this.toldCount += 1;
        this.told.set(trackKey, { commitNumber, toldAt: this.toldCount });
        return true;
    }

    private wasToldSince(trackKey: string, count: number): boolean {
        return (this.told.read(trackKey)?.toldAt ?? Number.NEGATIVE_INFINITY) > count;
    }

    /**
     * A listed or committed record keeps whether its look lost a commit, and a wait its look set after a failure, a
     * block or a lost commit: neither a list nor an admission cuts it short. Any other look the lane remembered follows
     * the record, which may now be earlier.
     */
    private rememberListed(
        trackKey: string,
        conversation: ALSessionConversation,
        waiting: ALSessionLookMemory.Look | undefined,
        nowMs: number
    ): void {
        this.rememberAt(trackKey, conversation, {
            atMs: toEarlierAtMs(
                computeALSessionLookAtMs(conversation, this.dependencies.carrier, nowMs),
                computeNoticesAtMs(conversation, this.dependencies.workerId, nowMs)
            ),
            waits: false
        });
        const listed = this.looks.read(trackKey);
        if (listed === undefined || waiting === undefined) {
            return;
        }
        const waits = waiting.waits && waiting.atMs > nowMs;
        this.looks.set(trackKey, {
            ...listed,
            atMs: waits ? Math.max(listed.atMs, waiting.atMs) : listed.atMs,
            lostCommit: waiting.lostCommit,
            waits
        });
    }

    /** The record's next look at `atMs`; with no time, at the next delivery while it holds notices, else forgotten. */
    private rememberAt(
        trackKey: string,
        conversation: ALSessionConversation,
        next: Readonly<{ atMs: number | undefined; waits: boolean; }>
    ): void {
        const tells = conversation.notices.length > 0;
        const message = conversation.gaps[0]?.message ?? conversation.notices[0]?.message ??
            conversation.arrived[0]?.message;
        const atMs = next.atMs ?? (tells ? Number.POSITIVE_INFINITY : undefined);
        if (atMs === undefined || message === undefined) {
            this.looks.delete(trackKey);
            return;
        }
        this.looks.set(trackKey, { atMs, message, tells, lostCommit: false, waits: next.waits });
    }

    private report(stage: 'look' | 'list' | 'listed-row', trackKey: string | null, error: Error): void {
        this.dependencies.diagnostics?.({
            kind: 'session-look-failed',
            workerId: this.dependencies.workerId,
            stage,
            trackKey,
            error: error.message
        });
    }
}

function toEarlierAtMs(left: number | undefined, right: number | undefined): number | undefined {
    return left === undefined ? right : right === undefined ? left : Math.min(left, right);
}

/** A record's notices are looked at now, or when another lane's claim on its first ends. */
function computeNoticesAtMs(conversation: ALSessionConversation, workerId: string, nowMs: number): number | undefined {
    const telling = conversation.notices[0]?.telling;
    if (conversation.notices.length === 0) {
        return undefined;
    }
    return telling === null || telling === undefined || telling.workerId === workerId
        ? nowMs
        : Math.max(nowMs, telling.untilMs);
}
