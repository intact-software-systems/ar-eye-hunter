import { ObservableLatestValue } from '../../cache/observable/observable-latest-value.ts';
import type { ObservableValue } from '../../cache/RepositoryInterfaces.ts';
import type { ALWorkCommittedRows } from './al-work-readiness-memory.ts';

/**
 * The rows one runtime of a session committed to a durable work type, for the runtime that drains it. A browser
 * announces it to the session's other tabs undecoded: a change of its shape bumps the envelope version in
 * `packages/shared-web/browser/al-runtime/browser-al-session-channel.ts`.
 */
export interface ALDurableWorkCommit {
    /** One store namespace and carrier name the same work type in every runtime of the session. */
    readonly workType: string;
    readonly rows: ALWorkCommittedRows;
}

/**
 * Which runtime of a session drains the session's durable work. Every runtime admits; only the owner
 * runs work batches, and a runtime that is not the owner announces each commit to the one that is.
 */
export interface ALDurableWorkOwnership {
    /** Turns true at most once and never back: an owner keeps the work until its runtimes are disposed. */
    readonly owned: ObservableValue<boolean>;
    isOwned(): boolean;
    /**
     * Whether no other runtime of the session owns the work beside this one: false where the Locks API is missing or
     * its request failed, so another tab may own it too and announces none of its commits.
     */
    ownsAlone(): boolean;
    announceCommit(commit: ALDurableWorkCommit): void;
    /**
     * The owner's lane of `workType` hears every commit another runtime announced for it. A runtime
     * hears nothing while it does not own the work, so no commit is announced twice.
     */
    onForeignCommit(workType: string, listener: (rows: ALWorkCommittedRows) => void): () => void;
}

/** Settles `true` once `ownership` is owned, or `false` when `signal` aborts before it is. */
export async function awaitALDurableWorkOwned(
    ownership: ALDurableWorkOwnership,
    signal: AbortSignal
): Promise<boolean> {
    if (ownership.isOwned() || signal.aborted) {
        return ownership.isOwned();
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const onAbort = () => resolve(false);
    signal.addEventListener('abort', onAbort, { once: true });
    const subscription = ownership.owned.onChangeDo(() => {
        if (ownership.isOwned()) {
            resolve(true);
        }
    });
    const owned = await promise;
    subscription.unsubscribe();
    signal.removeEventListener('abort', onAbort);
    return owned;
}

/**
 * A session ownership as one runtime's durable lane sees it: not owned until `release`, then as `ownership` stands. The
 * runtime holds its lane's first claim this way until something it must run before any of its work has run. Commits
 * and their announcements are `ownership`'s own.
 */
export class ALHeldDurableWorkOwnership implements ALDurableWorkOwnership {
    readonly owned = new ObservableLatestValue<boolean>().set(false);
    private readonly ownership: ALDurableWorkOwnership;
    private held = true;

    constructor(ownership: ALDurableWorkOwnership) {
        this.ownership = ownership;
        // `ownership` turns true at most once and never back, so the subscription lives as long as the lane.
        ownership.owned.onChangeDo(() => this.follow());
    }

    isOwned(): boolean {
        return this.owned.peek() === true;
    }

    /** Lets the lane own its work once `ownership` does; a second release changes nothing. */
    release(): void {
        this.held = false;
        this.follow();
    }

    ownsAlone(): boolean {
        return this.ownership.ownsAlone();
    }

    announceCommit(commit: ALDurableWorkCommit): void {
        this.ownership.announceCommit(commit);
    }

    onForeignCommit(workType: string, listener: (rows: ALWorkCommittedRows) => void): () => void {
        return this.ownership.onForeignCommit(workType, listener);
    }

    private follow(): void {
        if (!this.held && !this.isOwned() && this.ownership.isOwned()) {
            this.owned.accept(true);
        }
    }
}

/** One durable lane's place in its session's ownership: the work type its commits are announced under. */
export interface ALDurableWorkLaneOwnership {
    readonly ownership: ALDurableWorkOwnership;
    readonly workType: string;
}

/**
 * The ownership of a runtime whose durable store no other runtime drains: the server's, Node's, and a
 * browser's without the Locks API. It owns its work from construction, so nothing is ever announced.
 */
export const ALWAYS_OWNED_AL_DURABLE_WORK: ALDurableWorkOwnership = {
    owned: new ObservableLatestValue<boolean>().set(true),
    isOwned: () => true,
    ownsAlone: () => true,
    announceCommit: () => undefined,
    onForeignCommit: () => () => undefined
};

/**
 * Whether another tab may own the work beside this one and announce nothing of it: a memory lane's store (no ownership)
 * is its page's own.
 */
export function isALDurableWorkShared(ownership: ALDurableWorkOwnership | undefined): boolean {
    return ownership !== undefined && !ownership.ownsAlone();
}

/** A lane without a session ownership (a memory lane) owns its work from construction. */
export function toALDurableWorkLaneOwnership(
    ownership: ALDurableWorkOwnership | undefined,
    workType: string
): ALDurableWorkLaneOwnership | undefined {
    return ownership === undefined ? undefined : { ownership, workType };
}
