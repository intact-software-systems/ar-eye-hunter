import type { ApiJsonObject, ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import type { CupCommand } from '../../src/tournament/cup.ts';
import type {
    TournamentCommand,
    TournamentReply,
    TournamentView
} from '../../src/tournament/roster.ts';
import type {
    ScreenCommand,
    ScreenMode,
    TournamentScreen
} from '../../src/tournament/screen.ts';
import type { LiveStation } from '../../src/tournament/station-view.ts';
import { computeRoster, type Roster } from './compute-roster.ts';
import {
    computeCup,
    createCup,
    type Cup,
    type CupAccess,
    type CupActor
} from './cup.ts';
import { isStationCommand, isTournamentCommand } from './is-tournament-command.ts';
import { pilotRestriction } from './pilot.ts';
import { StationAssignments } from './station-assignments.ts';
import { toStationView, toTournamentView } from './to-tournament-view.ts';
import {
    TournamentJournal,
    type TournamentSnapshot,
    type TournamentStorage
} from './tournament-journal.ts';

interface TournamentOptions extends TournamentStorage {
    now(): number;
}

export class Tournament {
    private readonly journal: TournamentJournal;
    private mode: ScreenMode = 'auto';
    private invitation: string | null = null;
    private roster: Roster | undefined;
    private cup: Cup | undefined;
    private readonly stations = new StationAssignments();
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
        if (this.cup) {
            this.invitation = null;
        }
        for (const station of this.stations.unboundStations(this.cup)) {
            this.recall(station);
        }
    }

    screen(): TournamentScreen | null {
        const view = this.project(
            { principalId: null, organizer: false, station: null },
            this.journal.getCommitted(this)
        );
        return view ? { view, mode: this.mode, invitation: this.invitation } : null;
    }

    get open() {
        return !!this.journal.getCommitted(this);
    }

    pairStation(station: 1 | 2) {
        if (!this.open || !this.stations.pair(station)) {
            return false;
        }
        this.seen.set(station, this.now());
        return true;
    }

    async revokeStation(station: 1 | 2) {
        if (!this.stations.startRecall(station)) {
            return;
        }
        this.seen.delete(station);
        try {
            await this.journal.run(this, () => this.recall(station));
        }
        finally {
            this.stations.endRecall(station);
        }
    }

    private recall(station: 1 | 2) {
        const assignment = this.cup?.assignments.find((entry) => entry.station === station);
        if (assignment) {
            const { slot, attempt } = assignment;
            this.play({ type: 'reschedule', slot, attempt }, { organizer: true, station: null, principalId: null });
        }
    }

    private access(roster: Roster, actor: CupActor): CupAccess {
        const cutoff = this.now() - 6000;
        const online = (id: string | number) => (this.seen.get(id) ?? -Infinity) > cutoff;
        return { actor, roster, stations: this.stations.numbers().filter(online), online };
    }

    stationView(station: 1 | 2, request: ApiJsonObject) {
        return this.journal.run(this, () => this.readStation(station, request.command));
    }

    private readStation(station: 1 | 2, command: ApiJsonValue | undefined): LiveStation | undefined {
        if (!this.roster || !this.stations.has(station)) {
            return;
        }
        this.seen.set(station, this.now());
        const actor = { principalId: null, organizer: false, station };
        const error = command === undefined
            ? null
            : isStationCommand(command)
            ? this.play(command, actor)
            : 'Invalid station action.';
        const view = this.project(actor, this.snapshot());
        return toStationView(view, { station, call: this.stations.getCall(station) }, error);
    }

    respond(event: RoomEvent.View, ticket: ApiJsonObject) {
        const command = decodeTournamentCommand(ticket.command);
        return this.journal.run(this, () => this.answer(event, command, ticket.revision), (reply) => {
            if (reply.error !== null) {
                return;
            }
            if (command?.type === 'lock') {
                this.invitation = null;
            }
            if (command?.type === 'call') {
                this.stations.bindCall(command);
            }
        });
    }

    private answer(
        event: RoomEvent.View,
        command: TournamentCommand | undefined,
        revision: ApiJsonValue | undefined
    ): TournamentReply {
        const actor = { principalId: event.principalId, organizer: event.isOrganizer, station: null };
        this.seen.set(event.principalId, this.now());
        const error = command
            ? pilotRestriction(command) ?? this.apply(event, command, revision)
            : 'Invalid tournament request.';
        return { error, view: this.project(actor, this.snapshot()) };
    }

    private apply(
        event: RoomEvent.View,
        command: TournamentCommand,
        revision: ApiJsonValue | undefined
    ) {
        const actor = { principalId: event.principalId, organizer: event.isOrganizer, station: null };
        switch (command.type) {
            case 'read':
                return null;
            case 'screen':
                return this.updateScreen(command, actor);
            case 'ready':
            case 'turn':
            case 'call':
            case 'physical':
                return this.play(command, actor);
        }
        if (revision !== (this.roster?.revision ?? 0)) {
            return 'The tournament changed. Check the latest draw and try again.';
        }
        if (command.type === 'reschedule' || command.type === 'report' || command.type === 'witness') {
            return this.play(command, actor);
        }
        if (this.cup) {
            return 'The draw is locked.';
        }
        if (command.type === 'lock') {
            return this.lockDraw(actor);
        }
        const result = computeRoster(this.roster, event, command);
        if (result.right) {
            this.roster = result.right;
        }
        return result.left ?? null;
    }

    private lockDraw(actor: CupActor) {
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

    private updateScreen(command: ScreenCommand, actor: CupActor) {
        if (!actor.organizer || !this.roster || (this.cup && command.invitation !== null)) {
            return 'Only the organizer can operate this screen during the current phase.';
        }
        this.mode = command.mode;
        this.invitation = command.invitation;
        return null;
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

    private project(actor: CupActor, snapshot: TournamentSnapshot | undefined): TournamentView | null {
        const roster = snapshot?.roster;
        if (!roster) {
            return null;
        }
        return toTournamentView(this.access(roster, actor), snapshot.cup, {
            game: this.game,
            tableCount: this.tableCount,
            mode: this.mode,
            showingInvitation: snapshot.cup === null && this.invitation !== null
        });
    }
}

function decodeTournamentCommand(value: unknown): TournamentCommand | undefined {
    return isTournamentCommand(value) ? value : undefined;
}
