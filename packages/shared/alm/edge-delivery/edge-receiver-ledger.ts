import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import type { EdgeDeliveryReceiverPolicy } from './edge-delivery-policy.ts';
import {
    hasPositionGap,
    toRangesFrom,
    toRangesWith,
    type PositionRange
} from './position-ranges.ts';

interface ReceivedStream {
    readonly roomKey: string;
    readonly senderId: string;
    readonly stream: string;
    /** The newest ones, as many as one statement may name; the sender repeats what the others confirmed. */
    readonly ranges: readonly PositionRange[];
    readonly lowestOpenPosition: number;
    /** The page may have joined just before it, so what lies below it is not asked for. */
    readonly firstPosition: number;
    readonly latest: { readonly position: number; readonly copyNumber: number; readonly arrivedAtMs: number; };
    /** The sender was asked for every position missing up to here. */
    readonly askedThroughPosition: number;
}

/** What a room's senders are still owed, and when the next frame to them goes. */
interface OwedRoom {
    /** By stream, whether the answer takes the other way too. */
    readonly otherWayByStreamKey: Map<string, boolean>;
    lastConfirmedAtMs: number;
    dueAtMs: number | undefined;
}

export namespace EdgeReceiverLedger {
    export interface Copy {
        readonly roomKey: string;
        readonly senderId: string;
        readonly stream: string;
        readonly position: number;
        readonly lowestOpenPosition: number;
        /** Which of its message's copies it is, as its sender counts them. */
        readonly number: number;
        /** One way brought its sender nothing, so the answer takes another one too. */
        readonly takesEveryWay: boolean;
    }

    /** What this page has of one sender's stream, as it states it to that sender. */
    export interface Statement {
        readonly senderId: string;
        readonly stream: string;
        readonly ranges: readonly PositionRange[];
        readonly latest: { readonly position: number; readonly copyNumber: number; readonly heldMs: number; };
        /** It misses positions up to here, longer than reordering explains, and wants them now. */
        readonly asksThrough: number | undefined;
    }

    /** The statements that one frame carries to senders in one room. */
    export interface Confirmation {
        readonly roomKey: string;
        readonly statements: readonly Statement[];
        readonly takesOtherWay: boolean;
    }

    export interface Dependencies {
        readonly policy: EdgeDeliveryReceiverPolicy;
        readonly random: () => number;
    }
}

/**
 * The streams this page receives: which positions it has, and the confirmations it owes their senders. It says what it
 * has and never what was meant for it, which only the sender knows. In memory only (D1340).
 */
export class EdgeReceiverLedger {
    private readonly policy: EdgeDeliveryReceiverPolicy;
    private readonly random: () => number;
    private readonly streams = new Map<string, ReceivedStream>();
    /** By stream, when its new gap has lasted longer than reordering explains. */
    private readonly gapDueAtMsByStream = new Map<string, number>();
    private readonly rooms = new Map<string, OwedRoom>();
    private holdsFromMs = 0;

    constructor({ policy, random }: EdgeReceiverLedger.Dependencies) {
        this.policy = policy;
        this.random = random;
    }

    /** A repeat is owed a confirmation too: its sender did not get the last one in time. */
    acceptCopy(copy: EdgeReceiverLedger.Copy, nowMs: number): void {
        const key = toStreamKey(copy);
        const received = toReceivedStream(copy, this.streams.get(key), nowMs);
        // Newest last, so the bound forgets the stream that was silent the longest.
        this.streams.delete(key);
        this.streams.set(key, received);
        this.scheduleGapAsk(key, received, nowMs);
        this.forgetOldestStreams();
        const room = this.getRoom(copy.roomKey);
        room.otherWayByStreamKey.set(key, copy.takesEveryWay || (room.otherWayByStreamKey.get(key) ?? false));
        const heldUntilMs = nowMs < this.holdsFromMs ? nowMs : room.lastConfirmedAtMs + this.policy.confirmationHoldMs;
        room.dueAtMs = Math.min(room.dueAtMs ?? Infinity, Math.max(nowMs, heldUntilMs));
    }

    getEarliestDueAtMs(): number | undefined {
        const dueAtMs = [
            ...[...this.rooms.values()].map((room) => room.dueAtMs ?? Infinity),
            ...this.gapDueAtMsByStream.values()
        ];
        const earliestMs = dueAtMs.reduce((earliest, atMs) => Math.min(earliest, atMs), Infinity);
        return earliestMs === Infinity ? undefined : earliestMs;
    }

    takeDueConfirmations(nowMs: number): readonly EdgeReceiverLedger.Confirmation[] {
        for (const [key, dueAtMs] of [...this.gapDueAtMsByStream]) {
            if (dueAtMs <= nowMs) {
                this.gapDueAtMsByStream.delete(key);
                const stream = this.streams.get(key)!;
                this.streams.set(key, { ...stream, askedThroughPosition: toLastPosition(stream) });
                const room = this.getRoom(stream.roomKey);
                room.otherWayByStreamKey.set(key, room.otherWayByStreamKey.get(key) ?? false);
                room.dueAtMs = nowMs;
            }
        }
        return this.takeConfirmations((dueAtMs) => dueAtMs <= nowMs, nowMs);
    }

    /** Takes every confirmation still held, and holds none before `holdsFromMs`, for a page that is about to go. */
    takeHeldConfirmations(nowMs: number, holdsFromMs: number): readonly EdgeReceiverLedger.Confirmation[] {
        this.holdsFromMs = holdsFromMs;
        return this.takeConfirmations(() => true, nowMs);
    }

    private takeConfirmations(
        isDue: (dueAtMs: number) => boolean,
        nowMs: number
    ): readonly EdgeReceiverLedger.Confirmation[] {
        return [...this.rooms].filter(([, { dueAtMs }]) => dueAtMs !== undefined && isDue(dueAtMs))
            .flatMap(([roomKey, room]) => {
                const owed = [...room.otherWayByStreamKey];
                room.otherWayByStreamKey.clear();
                room.dueAtMs = undefined;
                room.lastConfirmedAtMs = nowMs;
                return [false, true].map((takesOtherWay) => ({
                    roomKey,
                    statements: owed.filter(([, takesIt]) => takesIt === takesOtherWay)
                        .flatMap(([key]) => this.streams.get(key) ?? [])
                        .map((stream) => toStatement(stream, nowMs)),
                    takesOtherWay
                })).filter(({ statements }) => statements.length > 0);
            });
    }

    private scheduleGapAsk(key: string, stream: ReceivedStream, nowMs: number): void {
        const { gapAsk } = this.policy;
        const { lowestOpenPosition, firstPosition, askedThroughPosition } = stream;
        const from = Math.max(lowestOpenPosition, firstPosition, askedThroughPosition + 1);
        if (gapAsk === undefined || !hasPositionGap(stream.ranges, from)) {
            this.gapDueAtMsByStream.delete(key);
        }
        else if (!this.gapDueAtMsByStream.has(key)) {
            this.gapDueAtMsByStream.set(key, nowMs + gapAsk.waitMs + Math.floor(this.random() * gapAsk.randomMs));
        }
    }

    private getRoom(roomKey: string): OwedRoom {
        const room = this.rooms.get(roomKey) ?? {
            otherWayByStreamKey: new Map<string, boolean>(),
            lastConfirmedAtMs: -Infinity,
            dueAtMs: undefined
        };
        this.rooms.set(roomKey, room);
        return room;
    }

    private forgetOldestStreams(): void {
        for (const key of this.streams.keys()) {
            if (this.streams.size <= this.policy.maxStreams) {
                return;
            }
            this.streams.delete(key);
            this.gapDueAtMsByStream.delete(key);
        }
    }
}

function toReceivedStream(
    copy: EdgeReceiverLedger.Copy,
    known: ReceivedStream | undefined,
    nowMs: number
): ReceivedStream {
    const lowestOpenPosition = Math.max(copy.lowestOpenPosition, known?.lowestOpenPosition ?? 1);
    return {
        roomKey: copy.roomKey,
        senderId: copy.senderId,
        stream: copy.stream,
        ranges: toRangesFrom(toRangesWith(known?.ranges ?? [], copy.position), lowestOpenPosition)
            .slice(-AL_MESSAGE_RESOURCE_LIMITS.repairRanges),
        lowestOpenPosition,
        firstPosition: known?.firstPosition ?? copy.position,
        latest: { position: copy.position, copyNumber: copy.number, arrivedAtMs: nowMs },
        askedThroughPosition: known?.askedThroughPosition ?? 0
    };
}

function toLastPosition({ ranges, askedThroughPosition }: ReceivedStream): number {
    return ranges.at(-1)?.[1] ?? askedThroughPosition;
}

/** It goes on asking for a gap it asked for before, as the first ask may be lost; the sender answers one of them. */
function toStatement(stream: ReceivedStream, nowMs: number): EdgeReceiverLedger.Statement {
    const { senderId, ranges, latest, lowestOpenPosition, firstPosition, askedThroughPosition } = stream;
    const from = Math.max(lowestOpenPosition, firstPosition);
    const isGapOpen = hasPositionGap(ranges.filter(([start]) => start <= askedThroughPosition), from);
    return {
        senderId,
        stream: stream.stream,
        ranges,
        latest: { position: latest.position, copyNumber: latest.copyNumber, heldMs: nowMs - latest.arrivedAtMs },
        asksThrough: isGapOpen ? askedThroughPosition : undefined
    };
}

function toStreamKey({ senderId, stream }: EdgeReceiverLedger.Copy): string {
    return `${senderId}/${stream}`;
}
