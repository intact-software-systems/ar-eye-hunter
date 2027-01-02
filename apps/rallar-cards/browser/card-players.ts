import { expect, type Page } from '@playwright/test';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import {
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeRoomMoveListRead, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { decodeRoomShare } from '@shared/api/room-move-lists/room-shares.ts';

import type { Card } from '../src/card-deck.ts';
import { seats, type Seat } from '../src/card-seats.ts';
import { computePlayError } from '../src/hearts/hearts-rules.ts';
import {
    computeHeartsRanks,
    computeRequiredLacks,
    replayHeartsMatch,
    toHeartsHand
} from '../src/hearts/replay-hearts-match.ts';
import { dealAndCheck, passCards, readSeats } from './hand.ts';

/** The fourth hand passes nothing. */
const passes = [
    { direction: 'left', offset: 1 },
    { direction: 'right', offset: 3 },
    { direction: 'across', offset: 2 },
    null
] as const;

interface PageAccess {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
}

/** Reloads the page and takes the address and the credentials of its move list from its own request. */
export async function reloadForAccess(page: Page): Promise<PageAccess> {
    const [request] = await Promise.all([
        page.waitForRequest((candidate) =>
            candidate.method() === 'GET' && new URL(candidate.url()).pathname.endsWith('/move-list')
        ),
        page.reload()
    ]);
    const { authorization, 'x-client-id': clientId } = await request.allHeaders();
    return { url: request.url().replace(/\?.*$/u, ''), headers: { authorization, 'x-client-id': clientId } };
}

/**
 * Plays cards for the seats of these pages, with the pages' own functions and credentials. A whole match by hand takes
 * hours. The pages stay open, follow along and report the result themselves.
 */
export class CardPlayers {
    private moves: readonly RoomMoveList.Move[] = [];
    private listId = '';
    private readonly pages: readonly Page[];
    /** In seat order. */
    private readonly access: readonly PageAccess[];

    private constructor(pages: readonly Page[], access: readonly PageAccess[]) {
        this.pages = pages;
        this.access = access;
    }

    /** Every page reloads and finds its hand again. */
    static async reload(pages: readonly Page[]): Promise<CardPlayers> {
        const order = await readSeats(pages);
        const access = await Promise.all(pages.map(reloadForAccess));
        return new CardPlayers(pages, seats.map((seat) => access[order.indexOf(seat)]));
    }

    /**
     * Plays the match to its end, and waits until every page shows the agreed result. The pages deal and pass every
     * further hand. Answers the rank of each page's player, in the order of the pages.
     */
    async finishMatch(): Promise<readonly number[]> {
        await this.finishHand();
        let ranks = computeHeartsRanks(this.moves);
        for (let hand = 1; ranks === null; hand++) {
            await dealAndCheck(
                [this.pages[hand % 4], ...this.pages.filter((_, index) => index !== hand % 4)],
                'Next hand'
            );
            const pass = passes[hand % 4];
            if (pass) {
                await expect(this.pages[0].getByText('Pass ' + pass.direction)).toBeVisible();
                await passCards(this.pages, pass.offset);
            }
            await this.finishHand();
            ranks = computeHeartsRanks(this.moves);
        }
        for (const page of this.pages) {
            await expect(page.getByText(/(South|West|North|East) wins/)).toBeVisible();
            await expect(page.getByText('The result counts. At least three of the four pages confirmed it.'))
                .toBeVisible();
        }
        const order = await readSeats(this.pages);
        return order.map((seat) => ranks[seat]);
    }

    /** Plays the hand in play to its end, and waits until every page shows it. */
    private async finishHand(): Promise<void> {
        await this.readMoves();
        const { deal } = replayHeartsMatch(this.moves);
        const shares = await Promise.all(
            seats.map(async (seat) => decodeRoomShare(await this.request(seat, '/shares/' + deal)))
        );
        for (let match = replayHeartsMatch(this.moves); match.phase === 'play'; match = replayHeartsMatch(this.moves)) {
            const hands = shares.map((share) => toHeartsHand(match, share));
            const seat = match.table.turn ?? seats.find((player) => hands[player].includes('♣2'))!;
            const card = hands[seat].find((other) => !computePlayError(match.table, hands[seat], other))!;
            await this.play(seat, card, computeRequiredLacks(match, card));
        }
        for (const page of this.pages) {
            await expect(page.getByText('Hand complete')).toBeVisible();
        }
    }

    private async readMoves(): Promise<void> {
        for (let isComplete = false; !isComplete;) {
            const read = decodeRoomMoveListRead(await this.request(0, '?from=' + (this.moves.length + 1)));
            this.moves = [...this.moves, ...read.moves];
            this.listId = read.list!.listId;
            isComplete = this.moves.length === read.list!.lastNumber;
        }
    }

    private async play(seat: Seat, card: Card, lacks: readonly Card[]): Promise<void> {
        const { deal } = replayHeartsMatch(this.moves);
        const change: RoomMoveListChange = {
            action: 'append',
            listId: this.listId,
            expectedNumber: this.moves.length + 1,
            value: { card },
            proof: { deal: deal!, holds: [card], lacks }
        };
        const outcome = decodeRoomMoveListOutcome(
            await this.request(seat, '/requests/' + crypto.randomUUID(), { method: 'POST', data: change })
        );
        if (outcome.status !== 'appended') {
            throw new Error('The list did not take ' + card + ': ' + JSON.stringify(outcome));
        }
        this.moves = [...this.moves, outcome.move];
    }

    private async request(
        seat: Seat,
        path: string,
        options?: { readonly method: string; readonly data: object; }
    ): Promise<ApiJsonValue> {
        const { url, headers } = this.access[seat];
        const response = await this.pages[0].request.fetch(url + path, { ...options, headers });
        expect(response.status(), path).toBe(200);
        return response.json();
    }
}
