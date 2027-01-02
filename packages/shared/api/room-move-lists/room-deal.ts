import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';

/** What every seat gives away once after a deal. Nobody receives anything before every seat has given. */
export interface RoomPassRule {
    readonly count: number;
    /** How many seats further the values go; after the last seat comes the first. */
    readonly offset: number;
}

/** A deal as everyone may see it: the texts in the order the player named them, never the order they were dealt in. */
export interface RoomDeal {
    readonly values: readonly string[];
    /** How many values each seat gets. The rest is the pile, which nobody sees and every seat may take from. */
    readonly handSize: number;
    readonly pass: RoomPassRule | null;
}

/** A seat passed in the deal with this entry number. What it passed is not public. */
export interface RoomPass {
    readonly deal: number;
}

/** The seat takes `count` values from the pile of the deal with this entry number. What it gets is not public. */
export interface RoomTake {
    readonly deal: number;
    readonly count: number;
}

/**
 * What a move says about its seat's own share of a deal: the share contains all of `holds` and none of `lacks`. Both are
 * public. The list takes the move only when it is true, and the share stays as it is.
 */
export interface RoomShareProof {
    readonly deal: number;
    readonly holds: readonly string[];
    readonly lacks: readonly string[];
}

export function decodeRoomDeal(value: unknown): RoomDeal {
    const deal = requireRecord(value, 'Room deal');
    requireExactKeys(deal, ['values', 'handSize', 'pass'], 'Room deal');
    requireEpoch(deal.handSize, 'Number of values in a dealt hand');
    return {
        values: decodeRoomDealTexts(deal.values, 'Dealt values'),
        handSize: deal.handSize,
        pass: deal.pass === null ? null : decodeRoomPassRule(deal.pass)
    };
}

export function decodeRoomPass(value: unknown): RoomPass {
    const pass = requireRecord(value, 'Room pass');
    requireExactKeys(pass, ['deal'], 'Room pass');
    requirePositiveInteger(pass.deal, 'Room deal number');
    return { deal: pass.deal };
}

/** What a move says of its seat's share and what it takes from the pile, which both belong to one deal. */
export function decodeRoomProofAndTake(
    value: unknown
): { readonly proof?: RoomShareProof; readonly take?: RoomTake; } {
    const { proof, take } = requireRecord(value, 'Room move');
    const facts = {
        ...(proof === undefined ? {} : { proof: decodeRoomShareProof(proof) }),
        ...(take === undefined ? {} : { take: decodeRoomTake(take) })
    };
    if (facts.proof && facts.take && facts.proof.deal !== facts.take.deal) {
        throw new TypeError('Room move names two deals');
    }
    return facts;
}

function decodeRoomTake(value: unknown): RoomTake {
    const take = requireRecord(value, 'Room take');
    requireExactKeys(take, ['deal', 'count'], 'Room take');
    requirePositiveInteger(take.deal, 'Room deal number');
    requirePositiveInteger(take.count, 'Number of taken values');
    return { deal: take.deal, count: take.count };
}

function decodeRoomShareProof(value: unknown): RoomShareProof {
    const proof = requireRecord(value, 'Room share proof');
    requireExactKeys(proof, ['deal', 'holds', 'lacks'], 'Room share proof');
    requirePositiveInteger(proof.deal, 'Room deal number');
    return {
        deal: proof.deal,
        holds: decodeRoomDealTexts(proof.holds, 'Held values'),
        lacks: decodeRoomDealTexts(proof.lacks, 'Lacking values')
    };
}

export function decodeRoomPassRule(value: unknown): RoomPassRule {
    const rule = requireRecord(value, 'Room pass rule');
    requireExactKeys(rule, ['count', 'offset'], 'Room pass rule');
    requirePositiveInteger(rule.count, 'Number of passed values');
    requirePositiveInteger(rule.offset, 'Room pass offset');
    return { count: rule.count, offset: rule.offset };
}

/** Distinct texts. An error names none of them, because they may be hidden. */
export function decodeRoomDealTexts(value: unknown, label: string): readonly string[] {
    if (!Array.isArray(value)) {
        throw new TypeError(`${label} must be a list`);
    }
    const texts = value.map((text): string => {
        requireString(text, label);
        return text;
    });
    if (new Set(texts).size !== texts.length) {
        throw new TypeError(`${label} must be distinct`);
    }
    return texts;
}
