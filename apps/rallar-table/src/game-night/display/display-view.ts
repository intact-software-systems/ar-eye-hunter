import type { NightGame, RoundView } from '../round.ts';
import type { EveningStandings } from '../standings/standings.ts';

export interface DisplayTable {
    readonly computer: boolean;
    readonly view: RoundView | null;
}

export interface LiveDisplay {
    readonly status: 'live';
    readonly game: NightGame;
    readonly tables: readonly DisplayTable[];
    readonly scores: EveningStandings;
    readonly now: number;
}

export interface PendingDisplay {
    readonly status: 'pending';
    readonly code: string;
    readonly expiresAt: number;
}

export type DisplayView = PendingDisplay | LiveDisplay | { readonly status: 'revoked'; };
