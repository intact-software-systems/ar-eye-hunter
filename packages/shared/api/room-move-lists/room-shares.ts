import { Either } from '../../resilience/Either.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';
import {
    decodeRoomDealTexts,
    type RoomDeal,
    type RoomPassRule,
    type RoomShareProof,
    type RoomTake
} from './room-deal.ts';
import type { RoomMoveListChange } from './room-move-list-change.ts';

/** What one deal hid. Whoever runs the list keeps it beside the list, and no move, outcome or notice carries it. */
export interface RoomSharesRecord {
    readonly roomRef: GroupRef;
    /** The number of the deal's entry in the list. */
    readonly deal: number;
    readonly pass: RoomPassRule | null;
    /** What each seat was dealt and what it took, in seat order. */
    readonly dealt: readonly (readonly string[])[];
    /** What each seat passed, in seat order; null until it did. */
    readonly passed: readonly (readonly string[] | null)[];
    /** What no seat has yet, in the order it is taken. */
    readonly pile: readonly string[];
}

/** One seat's own view of a deal. `values` changes when the last seat has passed and when this seat takes from the pile. */
export interface RoomShare {
    readonly deal: number;
    readonly values: readonly string[];
    readonly passed: readonly string[] | null;
}

/** What a change needs to know that the players may not. */
export interface RoomHiddenState {
    /** The values of the asked deal in the order they are given out; null for every other change. */
    readonly shuffled: readonly string[] | null;
    /** The values of the asked roll, which nobody sees before the list takes the move; null for every other change. */
    readonly rolled: readonly number[] | null;
    /** The shares of the deal that the change names; null when it names none or there is no such deal. */
    readonly shares: RoomSharesRecord | null;
}

export interface RoomSharesInput {
    readonly roomRef: GroupRef;
    readonly number: number;
    readonly deal: RoomDeal;
    /** The deal's values in the order they are given out. */
    readonly shuffled: readonly string[];
    readonly seatCount: number;
}

/** There is a value to give out, and a pass fits a hand and leaves its seat. */
export function computeRoomShares(
    { roomRef, number, deal: { values, handSize, pass }, shuffled, seatCount }: RoomSharesInput
): Either<RoomMoveListChange.Refusal, RoomSharesRecord> {
    const handedOut = handSize * seatCount;
    if (
        values.length < Math.max(handedOut, 1) || pass !== null && (pass.count > handSize || pass.offset >= seatCount)
    ) {
        return Either.ofLeft('deal-too-small');
    }
    const seats = Array.from({ length: seatCount }, (_, index) => index);
    return Either.ofRight({
        roomRef,
        deal: number,
        pass,
        dealt: seats.map((index) => shuffled.slice(index * handSize, (index + 1) * handSize)),
        passed: seats.map(() => null),
        pile: shuffled.slice(handedOut)
    });
}

/** The shares after this seat passed `values`. */
export function computeRoomSharesPass(
    shares: RoomSharesRecord,
    seat: number,
    values: readonly string[]
): Either<RoomMoveListChange.Refusal, RoomSharesRecord> {
    const index = seat - 1;
    if (shares.pass === null || shares.passed[index] !== null) {
        return Either.ofLeft('pass-closed');
    }
    if (values.length !== shares.pass.count || !values.every((value) => shares.dealt[index].includes(value))) {
        return Either.ofLeft('values-not-held');
    }
    return Either.ofRight({ ...shares, passed: shares.passed.with(index, values) });
}

/** The shares after this seat took the next `count` values of the pile. */
export function computeRoomSharesTake(
    shares: RoomSharesRecord | null,
    seat: number,
    { count }: RoomTake
): Either<RoomMoveListChange.Refusal, RoomSharesRecord> {
    if (shares === null) {
        return Either.ofLeft('deal-unavailable');
    }
    if (isPassOpen(shares)) {
        return Either.ofLeft('pass-open');
    }
    if (count > shares.pile.length) {
        return Either.ofLeft('pile-empty');
    }
    const index = seat - 1;
    return Either.ofRight({
        ...shares,
        dealt: shares.dealt.with(index, [...shares.dealt[index], ...shares.pile.slice(0, count)]),
        pile: shares.pile.slice(count)
    });
}

/** Why a move with this proof is refused, or null when the proof is true. */
export function findRoomShareProofRefusal(
    shares: RoomSharesRecord | null,
    seat: number,
    { holds, lacks }: RoomShareProof
): RoomMoveListChange.Refusal | null {
    if (shares === null) {
        return 'deal-unavailable';
    }
    if (isPassOpen(shares)) {
        return 'pass-open';
    }
    const { values } = toRoomShare(shares, seat);
    if (!holds.every((value) => values.includes(value))) {
        return 'values-not-held';
    }
    return lacks.some((value) => values.includes(value)) ? 'values-held' : null;
}

export function toRoomShare(shares: RoomSharesRecord, seat: number): RoomShare {
    const index = seat - 1;
    const dealt = shares.dealt[index];
    const passed = shares.passed[index];
    if (shares.pass === null || passed === null || isPassOpen(shares)) {
        return { deal: shares.deal, values: dealt, passed };
    }
    const received = shares.passed.at(index - shares.pass.offset)!;
    return {
        deal: shares.deal,
        values: [...dealt.filter((value) => !passed.includes(value)), ...received],
        passed
    };
}

export function decodeRoomShare(value: unknown): RoomShare {
    const share = requireRecord(value, 'Room share');
    requireExactKeys(share, ['deal', 'values', 'passed'], 'Room share');
    requirePositiveInteger(share.deal, 'Room deal number');
    return {
        deal: share.deal,
        values: decodeRoomDealTexts(share.values, 'Share'),
        passed: share.passed === null ? null : decodeRoomDealTexts(share.passed, 'Passed values')
    };
}

function isPassOpen({ pass, passed }: RoomSharesRecord): boolean {
    return pass !== null && passed.includes(null);
}
