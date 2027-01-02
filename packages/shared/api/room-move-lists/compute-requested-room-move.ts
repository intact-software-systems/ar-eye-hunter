import { Either } from '../../resilience/Either.ts';
import type { RoomDeal } from './room-deal.ts';
import type { RoomMoveListChange } from './room-move-list-change.ts';
import type { RoomMoveListRecord } from './room-move-list-record.ts';
import type { RoomMoveList } from './room-move-list.ts';
import {
    computeRoomShares,
    computeRoomSharesPass,
    computeRoomSharesTake,
    findRoomShareProofRefusal,
    type RoomHiddenState,
    type RoomSharesRecord
} from './room-shares.ts';

/** The changes that add an entry to the list. */
export type RoomMoveRequest = RoomMoveListChange.Append | RoomMoveListChange.Deal | RoomMoveListChange.Pass;

export interface RequestedRoomMove {
    readonly move: RoomMoveList.Move;
    /** The shares that a deal makes, and that a pass or a take changes; null for every other move. */
    readonly shares: RoomSharesRecord | null;
}

export interface RoomMoveRequestState {
    readonly list: RoomMoveListRecord;
    readonly next: Pick<RoomMoveList.Move, 'number' | 'seat' | 'acceptedAtEpochMs'>;
    readonly hidden: RoomHiddenState | null;
}

/** The entry that a seat's change becomes, before the limits of the list. */
export function computeRequestedRoomMove(
    { list, next, hidden }: RoomMoveRequestState,
    change: RoomMoveRequest
): Either<RoomMoveListChange.Refusal, RequestedRoomMove> {
    if (change.action === 'append' && (change.proof ?? change.take ?? change.roll) === undefined) {
        return Either.ofRight({ move: { ...next, value: change.value }, shares: null });
    }
    if (hidden === null) {
        return Either.ofLeft('server-only');
    }
    if (change.action === 'deal') {
        return computeDealMove({ list, next, hidden }, {
            values: change.values,
            handSize: change.handSize,
            pass: change.pass
        });
    }
    return change.action === 'pass'
        ? computePassMove(hidden.shares, next, change)
        : computeServerMove(hidden, next, change);
}

function computeDealMove(
    { list, next, hidden }: RoomMoveRequestState & { readonly hidden: RoomHiddenState; },
    dealt: RoomDeal
): Either<RoomMoveListChange.Refusal, RequestedRoomMove> {
    if (hidden.shuffled === null) {
        throw new TypeError('A room deal needs its shuffled values');
    }
    return computeRoomShares({
        roomRef: list.roomRef,
        number: next.number,
        deal: dealt,
        shuffled: hidden.shuffled,
        seatCount: list.seats.length
    }).mapRight((shares) => ({ move: { ...next, value: null, dealt }, shares }));
}

function computePassMove(
    held: RoomSharesRecord | null,
    next: RoomMoveRequestState['next'],
    { deal, values }: RoomMoveListChange.Pass
): Either<RoomMoveListChange.Refusal, RequestedRoomMove> {
    if (held === null) {
        return Either.ofLeft('deal-unavailable');
    }
    return computeRoomSharesPass(held, next.seat, values)
        .mapRight((shares) => ({ move: { ...next, value: null, passed: { deal } }, shares }));
}

/** A move with what only the server can add: it checks the claim, then gives from the pile and rolls the dice. */
function computeServerMove(
    { shares, rolled }: RoomHiddenState,
    next: RoomMoveRequestState['next'],
    { value, proof, take, roll }: RoomMoveListChange.Append
): Either<RoomMoveListChange.Refusal, RequestedRoomMove> {
    const refusal = proof === undefined ? null : findRoomShareProofRefusal(shares, next.seat, proof);
    if (refusal !== null) {
        return Either.ofLeft(refusal);
    }
    const move: RoomMoveList.Move = {
        ...next,
        value,
        ...(proof && { proof }),
        ...(take && { take }),
        ...(roll && { roll, rolled: requireRolledValues(rolled) })
    };
    return take === undefined
        ? Either.ofRight({ move, shares: null })
        : computeRoomSharesTake(shares, next.seat, take).mapRight((changed) => ({ move, shares: changed }));
}

function requireRolledValues(rolled: RoomHiddenState['rolled']): readonly number[] {
    if (rolled === null) {
        throw new TypeError('A room roll needs its drawn values');
    }
    return rolled;
}
