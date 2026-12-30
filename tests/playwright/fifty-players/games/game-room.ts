import type { Page } from '@playwright/test';

/** One action of one player, ready to be done. */
export interface GameTurn {
    readonly others: readonly Page[];
    readonly act: () => Promise<void>;
    /** Runs in every other player's page on each frame: the page's clock once it shows the action, false until then. */
    readonly readShownAt: ShownCondition;
}

interface ShownCondition {
    readonly readInPage: (expected: string) => number | false;
    readonly expected: string;
}

/** A room whose players are all in play. */
export interface GameRoom {
    /** Brings the room to its next action, over the start of a new round, game or drop when the last one ended. */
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

/** The address a new account is made from. The page takes the code out of its address as soon as it opens. */
export function toAccountAddress(address: string, accountInvitationCode: string | null): string {
    if (accountInvitationCode === null) {
        return address;
    }
    return address + (address.includes('#') ? '&' : '#') + 'account-code=' + accountInvitationCode;
}
