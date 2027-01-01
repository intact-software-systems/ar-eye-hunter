import type { Page } from '@playwright/test';

/**
 * How long a player may take to get one step further on the way into a room. It is far longer than a person would wait,
 * so that a slow server shows in the times a run reports and does not end the run before play.
 */
export const SEATED_WITHIN_MS = 90_000;

/** One action of one player, ready to be done. */
export interface GameTurn {
    /** Who acts, counted from 1. */
    readonly player: number;
    /** The players whose pages have to show the action. */
    readonly watchers: readonly number[];
    readonly act: () => Promise<void>;
    /** Runs in every watcher's page on each frame: the page's clock once it shows the action, false until then. */
    readonly readShownAt: ShownCondition;
}

interface ShownCondition {
    readonly readInPage: (expected: string) => number | false;
    readonly expected: string;
}

/** A room whose players are all seated. */
export interface GameRoom {
    /** Brings the room to its next action, over the start of a round, game or drop where one is due. */
    readonly prepareTurn: () => Promise<GameTurn>;
}

export interface GatherRoomInput {
    /** One page for each player, with the game's origin as its base; the first player opens the room. */
    readonly pages: readonly [Page, ...Page[]];
    /** What a new account needs where the server asks for it, or null. */
    readonly accountInvitationCode: string | null;
}

/** Brings the players into one room through the controls a person uses. */
export type GatherRoom = (input: GatherRoomInput) => Promise<GameRoom>;

export function computeOtherPlayers(playerCount: number, player: number): readonly number[] {
    return Array.from({ length: playerCount }, (_, index) => index + 1).filter((other) => other !== player);
}

/** The address a new account is made from. The page takes the code out of its address as soon as it opens. */
export function toAccountAddress(address: string, accountInvitationCode: string | null): string {
    if (accountInvitationCode === null) {
        return address;
    }
    return address + (address.includes('#') ? '&' : '#') + 'account-code=' + accountInvitationCode;
}
