import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomDeal } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { toRoomShare, type RoomShare, type RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

import { heartsRulesId } from '../../../apps/rallar-cards/public-description.ts';
import { deck, type Card } from '../../../apps/rallar-cards/src/card-deck.ts';
import { seats, type Seat } from '../../../apps/rallar-cards/src/card-seats.ts';
import { computePlayError } from '../../../apps/rallar-cards/src/hearts/hearts-rules.ts';
import {
    computeNextHeartsDeal,
    computeRequiredLacks,
    replayHeartsMatch,
    toHeartsHand,
    type HeartsMatch
} from '../../../apps/rallar-cards/src/hearts/replay-hearts-match.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const roomRef = { applicationId: 'rallar-cards', workspaceId: 'default', groupId: 'room' };
const players = ['anna', 'ben', 'cal', 'don'];
const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: players });
const listId = 'match';

/** A Hearts match on the list as the server runs it, with the order of each deal chosen by `random`. */
export class HeartsList {
    moves: readonly RoomMoveList.Move[] = [];
    private record: RoomMoveListRecord | null = null;
    private replayed: { readonly moves: readonly RoomMoveList.Move[]; readonly match: HeartsMatch; } | null = null;
    private shares: readonly RoomSharesRecord[] = [];
    private readonly random: () => number;

    constructor(random: () => number) {
        this.random = random;
        this.change(0, { action: 'open', listId, rulesId: heartsRulesId });
    }

    /** What every page makes of the moves. */
    get match(): HeartsMatch {
        if (this.replayed?.moves !== this.moves) {
            this.replayed = { moves: this.moves, match: replayHeartsMatch(this.moves) };
        }
        return this.replayed.match;
    }

    /** The cards that this seat still has, as its page reads them. */
    hand(seat: Seat): readonly Card[] {
        return toHeartsHand(this.match, this.share(seat)!);
    }

    /** What the server tells this seat of the deal in play. */
    share(seat: Seat): RoomShare | null {
        const shares = this.shares.find(({ deal }) => deal === this.match.deal);
        return shares ? toRoomShare(shares, seat + 1) : null;
    }

    deal(
        dealt: RoomDeal = computeNextHeartsDeal(this.match),
        shuffled: readonly string[] = computeShuffledOrder(deck, this.random)
    ): RoomMoveListChange.Outcome {
        const expectedNumber = this.moves.length + 1;
        return this.change(0, { action: 'deal', listId, expectedNumber, ...dealt }, shuffled);
    }

    pass(seat: Seat, values: readonly string[], deal = this.match.deal!): RoomMoveListChange.Outcome {
        return this.change(seat, { action: 'pass', listId, deal, values });
    }

    /** Plays the card with what the rules ask the seat to lack, or with another claim. */
    play(seat: Seat, card: Card, lacks: readonly Card[] = computeRequiredLacks(this.match, card)): RoomMoveListChange.Outcome {
        return this.change(seat, {
            action: 'append',
            listId,
            expectedNumber: this.moves.length + 1,
            value: { card },
            proof: { deal: this.match.deal!, holds: [card], lacks }
        });
    }

    /** Everything that the seat to move may play. */
    legalPlays(): readonly { readonly seat: Seat; readonly card: Card; }[] {
        const { table } = this.match;
        const hands = seats.map((seat) => this.hand(seat));
        const turn = table.turn ?? seats.find((seat) => hands[seat].includes('♣2'))!;
        return hands[turn].filter((card) => !computePlayError(table, hands[turn], card)).map((card) => ({ seat: turn, card }));
    }

    /** Deals a hand, passes and plays random legal cards to its end. */
    playHand(): void {
        this.deal();
        if (this.match.phase === 'pass') {
            seats.forEach((seat) => this.pass(seat, this.hand(seat).slice(0, 3)));
        }
        while (this.match.phase === 'play') {
            const plays = this.legalPlays();
            const { seat, card } = plays[Math.floor(this.random() * plays.length)];
            this.play(seat, card);
        }
    }

    /** Takes the last played card back. */
    withdraw(): void {
        this.moves = this.moves.slice(0, -1);
        this.record = { ...this.record!, lastNumber: this.moves.length };
    }

    private change(seat: Seat, change: RoomMoveListChange, shuffled: readonly string[] = []): RoomMoveListChange.Outcome {
        const deal = change.action === 'pass' ? change.deal : change.action === 'append' ? change.proof?.deal : undefined;
        const state = {
            snapshot,
            nowEpochMs: 1_000,
            list: this.record,
            hidden: { shuffled, rolled: null, shares: this.shares.find((shares) => shares.deal === deal) ?? null }
        };
        const player = { roomRef, principalId: players[seat], sessionId: players[seat] };
        const { outcome, write } = computeRoomMoveListChange(state, player, change);
        if (write) {
            this.record = write.list;
            this.moves = write.move ? [...this.moves, write.move] : this.moves;
            this.shares = write.shares
                ? [...this.shares.filter((shares) => shares.deal !== write.shares!.deal), write.shares]
                : this.shares;
        }
        return outcome;
    }
}
