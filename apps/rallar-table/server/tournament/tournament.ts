import type { ApiJsonObject, ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import { toParticipantCode } from '../../src/game-night/to-participant-code.ts';
import type { CupCommand } from '../../src/tournament/cup.ts';
import { entrantLabel } from '../../src/tournament/entrant-label.ts';
import type { TournamentCommand, TournamentReply, TournamentView } from '../../src/tournament/roster.ts';
import type { LiveStation } from '../../src/tournament/station-view.ts';
import { computeRoster, type Roster } from './compute-roster.ts';
import { computeCup, createCup, toCupView, type Cup, type CupAccess, type CupActor } from './cup.ts';
import { isTournamentCommand } from './is-tournament-command.ts';

import { TournamentJournal, type TournamentSnapshot, type TournamentStorage } from './tournament-journal.ts';

interface TournamentOptions extends TournamentStorage {
    readonly game: NightGame;
    readonly tableCount: number;
    now(): number;
}

export class Tournament {
    private readonly journal: TournamentJournal;
    private roster: Roster | undefined;
    private cup: Cup | undefined;
    private readonly stations = new Set<1 | 2>();
    private readonly seen = new Map<string | number, number>();
    private readonly game: NightGame;
    private readonly tableCount: number;
    private readonly now: () => number;

    constructor(options: TournamentOptions) {
        const { game, tableCount, now } = options;
        this.journal = new TournamentJournal(options);
        this.game = game;
        this.tableCount = tableCount;
        this.now = now;
    }

    snapshot(): TournamentSnapshot | undefined {
        return this.roster ? { roster: this.roster, cup: this.cup ?? null } : undefined;
    }

    recover(snapshot: TournamentSnapshot | undefined) {
        this.roster = snapshot?.roster;
        this.cup = snapshot?.cup ?? undefined;
        for (const assignment of this.cup?.assignments ?? []) {
            if (assignment.station !== null && !this.stations.has(assignment.station)) {
                this.revokeStation(assignment.station);
            }
        }
    }

    get open() {
        return !!this.roster;
    }

    pairStation(station: 1 | 2) {
        if (!this.open || this.stations.has(station)) {
            return false;
        }
        this.stations.add(station);
        this.seen.set(station, this.now());
        return true;
    }

    revokeStation(station: 1 | 2) {
        this.stations.delete(station);
        this.seen.delete(station);
        const assignment = this.cup?.assignments.find((entry) => entry.station === station);
        if (assignment) {
            const { slot, attempt } = assignment;
            this.play({ type: 'reschedule', slot, attempt }, { organizer: true, station: null, principalId: null });
        }
    }

    private access(roster: Roster, actor: CupActor): CupAccess {
        const cutoff = this.now() - 6000;
        const online = (id: string | number) => (this.seen.get(id) ?? -Infinity) > cutoff;
        return { actor, roster, stations: [...this.stations].filter(online), online };
    }

    stationView(station: 1 | 2, request: ApiJsonObject) {
        return this.journal.run(this, () => this.readStation(station, request.command));
    }

    private readStation(station: 1 | 2, command: unknown): LiveStation | undefined {
        if (!this.roster || !this.stations.has(station)) {
            return;
        }
        this.seen.set(station, this.now());
        const actor = { principalId: null, organizer: false, station };
        const error = command === undefined
            ? null
            : isTournamentCommand(command) && (command.type === 'turn' || command.type === 'ready')
            ? this.play(command, actor)
            : 'Invalid station action.';
        const view = this.project(actor);
        if (!view) {
            return;
        }
        const assignment = view.cup?.assignments.find((entry) => entry.station === station) ?? null;
        const labels = assignment?.players.map((id) => entrantLabel(view, id)) ?? [];
        return { status: 'live', station, title: view.title, assignment, labels, error };
    }

    respond(event: RoomEvent.View, ticket: ApiJsonObject) {
        return this.journal.run(this, () => this.answer(event, ticket));
    }

    private answer(event: RoomEvent.View, ticket: ApiJsonObject): TournamentReply {
        const { command, revision } = ticket;
        const actor = { principalId: event.principalId, organizer: event.isOrganizer, station: null };
        this.seen.set(event.principalId, this.now());
        const error = isTournamentCommand(command)
            ? this.apply(event, command, revision)
            : 'Invalid tournament request.';
        return { error, view: this.project(actor) };
    }

    private apply(
        event: RoomEvent.View,
        command: TournamentCommand,
        revision: ApiJsonValue | undefined
    ) {
        const actor = { principalId: event.principalId, organizer: event.isOrganizer, station: null };
        if (command.type === 'read') {
            return null;
        }
        if (command.type === 'ready' || command.type === 'turn') {
            return this.play(command, actor);
        }
        if (revision !== (this.roster?.revision ?? 0)) {
            return 'The tournament changed. Check the latest draw and try again.';
        }
        if (command.type === 'call' || command.type === 'reschedule') {
            return this.play(command, actor);
        }
        if (this.cup) {
            return 'The draw is locked.';
        }
        if (command.type === 'lock') {
            if (!this.roster || !actor.organizer) {
                return 'Only the organizer can lock the draw.';
            }
            const result = createCup(this.roster, this.game, this.tableCount);
            if (result.right) {
                this.cup = result.right;
                this.roster = { ...this.roster, revision: this.roster.revision + 1 };
            }
            return result.left ?? null;
        }
        const result = computeRoster(this.roster, event, command);
        if (result.right) {
            this.roster = result.right;
        }
        return result.left ?? null;
    }

    private play(command: CupCommand, actor: CupActor) {
        if (!this.cup || !this.roster) {
            return 'Wait for the draw.';
        }
        const result = computeCup(this.cup, command, this.access(this.roster, actor));
        if (result.right && result.right !== this.cup) {
            this.cup = result.right;
            this.roster = { ...this.roster, revision: this.roster.revision + 1 };
        }
        return result.left ?? null;
    }

    private project(actor: CupActor): TournamentView | null {
        const roster = this.roster;
        if (!roster) {
            return null;
        }
        const { principalId, organizer } = actor;
        const entrants = roster.entrants.map(({ id, name, publicName, present, owner, claimant }) => {
            const mine = owner !== null && owner === principalId;
            const label = publicName || mine || organizer ? name : 'Player ' + id;
            const requestedByMe = claimant !== null && claimant === principalId;
            const claim = claimant && (organizer || requestedByMe) ? toParticipantCode(claimant) : null;
            return { id, label, publicName, present, personal: owner !== null, mine, claim, requestedByMe };
        });
        const preview = this.cup ? null : createCup(roster, this.game, this.tableCount).right ?? null;
        const access = this.access(roster, actor);
        const cup = this.cup ? toCupView(this.cup, access) : null;
        return { revision: roster.revision, title: roster.title, entrants, stations: access.stations, preview, cup };
    }
}
