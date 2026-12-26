import type { ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import { toParticipantCode } from '../../src/game-night/to-participant-code.ts';
import type { TournamentReply, TournamentView } from '../../src/tournament/roster.ts';
import type { LiveStation } from '../../src/tournament/station-view.ts';
import { computeRoster, type Roster } from './compute-roster.ts';
import { isTournamentCommand } from './is-tournament-command.ts';

export class Tournament {
    private roster: Roster | undefined;

    private readonly stations = new Set<1 | 2>();

    get open() {
        return !!this.roster;
    }

    pairStation(station: 1 | 2) {
        if (!this.open || this.stations.has(station)) {
            return false;
        }
        this.stations.add(station);
        return true;
    }

    revokeStation(station: 1 | 2) {
        this.stations.delete(station);
    }

    stationView(station: 1 | 2): LiveStation | undefined {
        if (this.roster && this.stations.has(station)) {
            return { status: 'live', station, title: this.roster.title };
        }
    }

    respond(event: RoomEvent.View, ticket: ApiJsonObject): TournamentReply {
        const { command, revision } = ticket;
        if (!isTournamentCommand(command)) {
            return { error: 'Invalid tournament request.', view: null };
        }
        if (command.type === 'read') {
            return { error: null, view: toTournamentView(this.roster, event) };
        }
        if (revision !== (this.roster?.revision ?? 0)) {
            return {
                error: 'The tournament changed. Check the latest roster and try again.',
                view: toTournamentView(this.roster, event)
            };
        }
        const result = computeRoster(this.roster, event, command);
        if (result.right) {
            this.roster = result.right;
        }
        return { error: result.left ?? null, view: toTournamentView(this.roster, event) };
    }
}

function toTournamentView(
    roster: Roster | undefined,
    { principalId, isOrganizer }: RoomEvent.View
): TournamentView | null {
    if (!roster) {
        return null;
    }
    const entrants = roster.entrants.map(({ id, name, publicName, present, owner, claimant }) => {
        const mine = owner === principalId;
        const label = publicName || mine || isOrganizer ? name : 'Player ' + id;
        const requestedByMe = claimant === principalId;
        const claim = claimant && (isOrganizer || requestedByMe) ? toParticipantCode(claimant) : null;
        return { id, label, publicName, present, personal: owner !== null, mine, claim, requestedByMe };
    });
    return { revision: roster.revision, title: roster.title, entrants };
}
