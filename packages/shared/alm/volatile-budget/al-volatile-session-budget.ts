import { Either } from '../../resilience/Either.ts';
import { ALVolatileSessionReleaseQueue } from './al-volatile-session-release-queue.ts';

export const AL_VOLATILE_SESSION_MAX_ADMISSIONS = 1_000;
export const AL_VOLATILE_SESSION_MAX_BYTES = 4 * 1024 * 1024;
/** The furthest deadline an outbound admission may name: past it a send is refused, not held (D179). */
export const AL_VOLATILE_SESSION_MAX_AGE_MS = 5 * 60_000;
/** The ordering tracks of this session's own ordered sends the bound holds at once (D179). */
export const AL_VOLATILE_SESSION_MAX_TRACKS = 64;
/**
 * The longest an inbound admission counts: its deadline is the sender's clock and the sender's
 * choice, so a peer whose clock runs ahead or who names a far deadline must not hold this session's own sends
 * refused. An inbound envelope is delivered at once; only small rows outlive it.
 */
export const AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS = 30_000;
/**
 * The part of the count and byte limits kept for this session's own sends (D189): arrivals are never refused, so they
 * refuse an own send only once the own pool also holds this share of the limit it passes.
 */
export const AL_VOLATILE_SESSION_OWN_SHARE = 0.5;

export type ALVolatileSessionLimit = 'admissions' | 'bytes' | 'age' | 'tracks';

export interface ALVolatileSessionLimits {
    readonly maxAdmissions: number;
    readonly maxBytes: number;
    readonly maxAgeMs: number;
    readonly maxTracks: number;
}

/** Frozen: every session's ledger shares it, and each report returns it to the facade's readers. */
export const AL_VOLATILE_SESSION_LIMITS: ALVolatileSessionLimits = Object.freeze({
    maxAdmissions: AL_VOLATILE_SESSION_MAX_ADMISSIONS,
    maxBytes: AL_VOLATILE_SESSION_MAX_BYTES,
    maxAgeMs: AL_VOLATILE_SESSION_MAX_AGE_MS,
    maxTracks: AL_VOLATILE_SESSION_MAX_TRACKS
});

export interface ALVolatileSessionUsage {
    readonly admissions: number;
    readonly bytes: number;
    /** How long ago the oldest counted admission was admitted; 0 when nothing is counted. */
    readonly oldestAgeMs: number;
    readonly tracks: number;
}

/** One pool of the totals: this session's own admissions, or the arrivals it records (D189). */
export interface ALVolatileSessionPoolUsage {
    readonly admissions: number;
    readonly bytes: number;
}

/**
 * `overloaded` is the count or byte bound refusing this session's next own send; the age and track bounds refuse a
 * send without shedding others.
 */
export interface ALVolatileSessionReport {
    readonly usage: ALVolatileSessionUsage;
    readonly own: ALVolatileSessionPoolUsage;
    readonly inbound: ALVolatileSessionPoolUsage;
    readonly limits: ALVolatileSessionLimits;
    readonly overloaded: boolean;
}

export namespace ALVolatileSessionBudget {
    export interface Admission {
        readonly msgId: string;
        readonly bytes: number;
        readonly deadlineAtMs: number;
        readonly nowMs: number;
        /** The ordering track an ordered send holds; `undefined` for an unordered message, which holds none. */
        readonly trackKey: string | undefined;
    }

    export interface Refusal {
        readonly limit: ALVolatileSessionLimit;
        readonly usage: ALVolatileSessionUsage;
        readonly own: ALVolatileSessionPoolUsage;
        readonly limits: ALVolatileSessionLimits;
    }
}

type ALVolatileSessionPool = 'own' | 'inbound';

interface ALVolatileSessionEntry {
    readonly bytes: number;
    readonly admittedAtMs: number;
    /** The deadline it is released at; a raise moves it, and its one release, later. */
    readonly deadlineAtMs: number;
    readonly trackKey: string | undefined;
    readonly pool: ALVolatileSessionPool;
}

/**
 * Entries stay in admission order, so the first one held is the oldest; the release queue frees each at its own
 * deadline, and a track leaves the count with its last counted admission.
 */
export class ALVolatileSessionBudget {
    private readonly limits: ALVolatileSessionLimits;
    private readonly ownShare: ALVolatileSessionPoolUsage;
    private readonly entriesByMsgId = new Map<string, ALVolatileSessionEntry>();
    private readonly admissionsByTrackKey = new Map<string, number>();
    private readonly releases = new ALVolatileSessionReleaseQueue();
    private bytes = 0;
    private ownAdmissions = 0;
    private ownBytes = 0;

    constructor(limits: ALVolatileSessionLimits) {
        this.limits = limits;
        this.ownShare = {
            admissions: Math.floor(limits.maxAdmissions * AL_VOLATILE_SESSION_OWN_SHARE),
            bytes: Math.floor(limits.maxBytes * AL_VOLATILE_SESSION_OWN_SHARE)
        };
    }

    tryAdmit(
        input: ALVolatileSessionBudget.Admission
    ): Either<ALVolatileSessionBudget.Refusal, ALVolatileSessionUsage> {
        this.releaseDue(input.nowMs);
        const usage = this.toUsage(input.nowMs);
        if (this.entriesByMsgId.has(input.msgId)) {
            return Either.ofRight(usage);
        }
        const own = this.toOwnUsage();
        const limit = this.resolvePassedLimit(input, usage, own);
        return limit === undefined
            ? Either.ofRight(this.hold(input, 'own'))
            : Either.ofLeft({ limit, usage, own, limits: this.limits });
    }

    /**
     * Charges an id as `tryAdmit` does, and raises one already held to the larger bytes and the later deadline. A copy
     * that raises nothing is taken as it stands, so a clock that stepped back cannot refuse an identical retry. A raise
     * is refused past the age or byte bound and changes nothing then; it adds no admission and opens no track, so the
     * count and track bounds hold as they stand.
     */
    tryCharge(
        input: ALVolatileSessionBudget.Admission
    ): Either<ALVolatileSessionBudget.Refusal, ALVolatileSessionUsage> {
        this.releaseDue(input.nowMs);
        const held = this.entriesByMsgId.get(input.msgId);
        if (held === undefined) {
            return this.tryAdmit(input);
        }
        const raise = {
            bytes: Math.max(0, input.bytes - held.bytes),
            deadlineAtMs: Math.max(held.deadlineAtMs, input.deadlineAtMs)
        };
        const usage = this.toUsage(input.nowMs);
        if (raise.bytes === 0 && raise.deadlineAtMs === held.deadlineAtMs) {
            return Either.ofRight(usage);
        }
        const own = this.toOwnUsage();
        const limit = raise.deadlineAtMs - input.nowMs > this.limits.maxAgeMs
            ? 'age'
            : this.passesByteBound(usage, own, raise.bytes)
            ? 'bytes'
            : undefined;
        if (limit !== undefined) {
            return Either.ofLeft({ limit, usage, own, limits: this.limits });
        }
        return Either.ofRight(this.raise(input, held, raise));
    }

    /** Whether the ledger holds the id now: charged, or recorded, and not yet past its deadline. */
    isHeldAt(msgId: string, nowMs: number): boolean {
        this.releaseDue(nowMs);
        return this.entriesByMsgId.has(msgId);
    }

    /** A received message is never refused and never opens a counted track (D74, D179). */
    record(input: ALVolatileSessionBudget.Admission): ALVolatileSessionUsage {
        return this.hold({
            ...input,
            deadlineAtMs: Math.min(input.deadlineAtMs, input.nowMs + AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS),
            trackKey: undefined
        }, 'inbound');
    }

    readReport(nowMs: number): ALVolatileSessionReport {
        this.releaseDue(nowMs);
        const usage = this.toUsage(nowMs);
        const own = this.toOwnUsage();
        return {
            usage,
            own,
            inbound: { admissions: usage.admissions - own.admissions, bytes: usage.bytes - own.bytes },
            limits: this.limits,
            overloaded: this.passesAdmissionBound(usage, own) || this.passesByteBound(usage, own, 1)
        };
    }

    private resolvePassedLimit(
        input: ALVolatileSessionBudget.Admission,
        usage: ALVolatileSessionUsage,
        own: ALVolatileSessionPoolUsage
    ): ALVolatileSessionLimit | undefined {
        if (input.deadlineAtMs - input.nowMs > this.limits.maxAgeMs) {
            return 'age';
        }
        if (this.passesAdmissionBound(usage, own)) {
            return 'admissions';
        }
        if (this.passesByteBound(usage, own, input.bytes)) {
            return 'bytes';
        }
        const opensTrack = input.trackKey !== undefined && !this.admissionsByTrackKey.has(input.trackKey);
        return opensTrack && usage.tracks >= this.limits.maxTracks ? 'tracks' : undefined;
    }

    /** One more own admission passes the count bound only past both the total limit and the own share (D189). */
    private passesAdmissionBound(usage: ALVolatileSessionUsage, own: ALVolatileSessionPoolUsage): boolean {
        return usage.admissions + 1 > this.limits.maxAdmissions && own.admissions + 1 > this.ownShare.admissions;
    }

    private passesByteBound(usage: ALVolatileSessionUsage, own: ALVolatileSessionPoolUsage, bytes: number): boolean {
        return usage.bytes + bytes > this.limits.maxBytes && own.bytes + bytes > this.ownShare.bytes;
    }

    private hold(input: ALVolatileSessionBudget.Admission, pool: ALVolatileSessionPool): ALVolatileSessionUsage {
        this.releaseDue(input.nowMs);
        if (!this.entriesByMsgId.has(input.msgId) && input.deadlineAtMs > input.nowMs) {
            const entry = {
                bytes: input.bytes,
                admittedAtMs: input.nowMs,
                deadlineAtMs: input.deadlineAtMs,
                trackKey: input.trackKey,
                pool
            };
            this.entriesByMsgId.set(input.msgId, entry);
            this.releases.push({ msgId: input.msgId, deadlineAtMs: input.deadlineAtMs });
            this.bytes += input.bytes;
            this.holdOwn(entry);
            this.holdTrack(input.trackKey);
        }
        return this.toUsage(input.nowMs);
    }

    private releaseDue(nowMs: number): void {
        // The queue holds one release per held id, so every due release names a held entry.
        for (let due = this.releases.popDue(nowMs); due !== undefined; due = this.releases.popDue(nowMs)) {
            const entry = this.entriesByMsgId.get(due.msgId)!;
            this.entriesByMsgId.delete(due.msgId);
            this.bytes -= entry.bytes;
            this.releaseOwn(entry);
            this.releaseTrack(entry.trackKey);
        }
    }

    private raise(
        input: ALVolatileSessionBudget.Admission,
        held: ALVolatileSessionEntry,
        raise: Readonly<{ bytes: number; deadlineAtMs: number; }>
    ): ALVolatileSessionUsage {
        const raised = { ...held, bytes: held.bytes + raise.bytes, deadlineAtMs: raise.deadlineAtMs };
        this.entriesByMsgId.set(input.msgId, raised);
        this.bytes += raise.bytes;
        if (held.pool === 'own') {
            this.ownBytes += raise.bytes;
        }
        this.releases.moveLater(input.msgId, raise.deadlineAtMs);
        return this.toUsage(input.nowMs);
    }

    private holdOwn(entry: ALVolatileSessionEntry): void {
        if (entry.pool === 'own') {
            this.ownAdmissions += 1;
            this.ownBytes += entry.bytes;
        }
    }

    private releaseOwn(entry: ALVolatileSessionEntry): void {
        if (entry.pool === 'own') {
            this.ownAdmissions -= 1;
            this.ownBytes -= entry.bytes;
        }
    }

    private holdTrack(trackKey: string | undefined): void {
        if (trackKey !== undefined) {
            this.admissionsByTrackKey.set(trackKey, (this.admissionsByTrackKey.get(trackKey) ?? 0) + 1);
        }
    }

    private releaseTrack(trackKey: string | undefined): void {
        const admissions = trackKey === undefined ? undefined : this.admissionsByTrackKey.get(trackKey);
        if (trackKey === undefined || admissions === undefined) {
            return;
        }
        if (admissions > 1) {
            this.admissionsByTrackKey.set(trackKey, admissions - 1);
        }
        else {
            this.admissionsByTrackKey.delete(trackKey);
        }
    }

    private toOwnUsage(): ALVolatileSessionPoolUsage {
        return { admissions: this.ownAdmissions, bytes: this.ownBytes };
    }

    private toUsage(nowMs: number): ALVolatileSessionUsage {
        const oldest = this.entriesByMsgId.values().next().value;
        return {
            admissions: this.entriesByMsgId.size,
            bytes: this.bytes,
            oldestAgeMs: oldest === undefined ? 0 : Math.max(0, nowMs - oldest.admittedAtMs),
            tracks: this.admissionsByTrackKey.size
        };
    }
}
