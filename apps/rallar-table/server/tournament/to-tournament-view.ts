import { toParticipantCode } from '../../../../packages/shared/api/room-events/to-participant-code.ts';
import type { NightGame } from '../../src/game-night/round.ts';
import { entrantLabel } from '../../src/tournament/entrant-label.ts';
import type { TournamentView } from '../../src/tournament/roster.ts';
import type { ScreenMode } from '../../src/tournament/screen.ts';
import type { LiveStation } from '../../src/tournament/station-view.ts';
import { createCup, toCupView, type Cup, type CupAccess } from './cup.ts';

interface TournamentProjection {
    readonly game: NightGame;
    readonly tableCount: number;
    readonly mode: ScreenMode;
    readonly showingInvitation: boolean;
}

export function toTournamentView(
    access: CupAccess,
    active: Cup | null,
    projection: TournamentProjection
): TournamentView {
    const { roster, actor, stations } = access;
    const { mode, showingInvitation, game, tableCount } = projection;
    const { principalId, organizer } = actor;
    const entrants = roster.entrants.map(({ id, name, publicName, present, owner, claimant }) => {
        const mine = owner !== null && owner === principalId;
        const label = publicName || mine || organizer ? name : 'Player ' + id;
        const requestedByMe = claimant !== null && claimant === principalId;
        const claim = claimant && (organizer || requestedByMe) ? toParticipantCode(claimant) : null;
        return { id, label, publicName, present, personal: owner !== null, mine, claim, requestedByMe };
    });
    const preview = active ? null : createCup(roster, game, tableCount).right ?? null;
    const cup = active ? toCupView(active, access) : null;
    return {
        mode,
        showingInvitation,
        format: roster.format,
        mixedGames: roster.mixedGames,
        revision: roster.revision,
        title: roster.title,
        entrants,
        stations,
        preview,
        cup
    };
}

export function toStationView(
    view: TournamentView | null,
    station: 1 | 2,
    error: string | null
): LiveStation | undefined {
    if (!view) {
        return;
    }
    const assignment = view.cup?.assignments.find((entry) => entry.station === station) ?? null;
    const labels = assignment?.players.map((id) => entrantLabel(view, id)) ?? [];
    return { status: 'live', station, title: view.title, assignment, labels, error };
}
