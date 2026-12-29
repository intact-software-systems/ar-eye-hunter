import type { GroupRef } from '@shared/api/group-types.ts';
import type { TournamentScreen } from '../../tournament/screen.ts';
import type { NightGame, RoundView } from '../round.ts';
import type { EveningStandings } from '../standings/standings.ts';

export interface DisplayTable {
    readonly activity?: NightGame | 'hearts';
    readonly computer: boolean;
    readonly view: RoundView | null;
}

export interface LiveDisplay {
    readonly tournament: TournamentScreen | null;
    readonly lobby: GroupRef;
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

export function idleTableLabel(activity: DisplayTable['activity']) {
    return activity === 'hearts' ? 'Private game in Cards' : 'Waiting for players';
}
