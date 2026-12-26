import type { CupCommand, CupState, CupView } from './cup.ts';

import type { TournamentFormat } from './draw.ts';
import type { ScreenCommand, ScreenMode } from './screen.ts';
export const entrantLimit = 8;
export const entrantNameLength = 24;
export const tournamentTitleLength = 32;

export type TournamentCommand = RosterCommand | CupCommand | ScreenCommand | { readonly type: 'lock'; };

export type RosterCommand =
    | { readonly type: 'format'; readonly format: TournamentFormat; readonly mixedGames: boolean; }
    | { readonly type: 'read'; }
    | { readonly type: 'create'; readonly title: string; }
    | { readonly type: 'register' | 'add'; readonly name: string; readonly publicName: boolean; }
    | { readonly type: 'rename'; readonly id: number; readonly name: string; readonly publicName: boolean; }
    | { readonly type: 'attendance'; readonly id: number; readonly present: boolean; }
    | { readonly type: 'claim' | 'approve' | 'reject' | 'withdraw'; readonly id: number; };

export interface TournamentEntrant {
    readonly id: number;
    readonly label: string;
    readonly personal: boolean;
    readonly mine: boolean;
    readonly publicName: boolean;
    readonly present: boolean;
    readonly claim: string | null;
    readonly requestedByMe: boolean;
}

export interface TournamentView {
    readonly format: TournamentFormat;
    readonly mixedGames: boolean;
    readonly revision: number;
    readonly title: string;
    readonly mode: ScreenMode;
    readonly showingInvitation: boolean;
    readonly stations: readonly (1 | 2)[];
    readonly preview: CupState | null;
    readonly cup: CupView | null;
    readonly entrants: readonly TournamentEntrant[];
}

export interface TournamentReply {
    readonly view: TournamentView | null;
    readonly error: string | null;
}
