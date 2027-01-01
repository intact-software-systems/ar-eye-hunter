import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import type { LiveDisplay } from '../src/game-night/display/display-view.ts';
import { turnSeconds, type NightGame } from '../src/game-night/round.ts';
import { isEventGame } from '../src/game-night/table-layout.ts';
import type { TournamentReply } from '../src/tournament/roster.ts';
import { EveningScores } from './evening-scores.ts';
import type { TableSnapshotStore } from './persistence/table-snapshot-store.ts';
import { TableRound } from './table-round.ts';
import { socketOpen, type TableSocket } from './table-socket.ts';
import { Tournament } from './tournament/tournament.ts';
import {
    readTableEvent,
    verifyRound,
    type LobbyAccess
} from './verify-round.ts';

export namespace EventCourts {
    export interface Dependencies {
        snapshots?(): Promise<TableSnapshotStore>;
        readonly target: string;
        readonly timers: Timers;
        readonly random: () => number;
        readonly newMatchId: () => string;
    }
    export interface Lobby {
        readonly game: NightGame;
        readonly selected: boolean;
        readonly rotation: readonly NightGame[];
        readonly closesAt: number;
        readonly courts: Map<string, TableRound>;
        readonly scores: EveningScores;
        readonly tournament: Tournament;
        readonly cancelExpiry: () => void;
    }
}

export class EventCourts {
    private readonly lobbies = new Map<string, EventCourts.Lobby>();
    private readonly dependencies: EventCourts.Dependencies;
    private ended = false;

    constructor(dependencies: EventCourts.Dependencies) {
        this.dependencies = dependencies;
    }

    private getActiveLobby(event: RoomEvent.View, now: number) {
        const lobby = this.lobbies.get(event.lobby.groupId);
        return lobby && lobby.closesAt === event.closesAt && now < lobby.closesAt ? lobby : undefined;
    }

    activeTournament(event: RoomEvent.View) {
        const tournament = this.getActiveLobby(event, this.dependencies.timers.nowMs())?.tournament;
        return tournament?.open ? tournament : undefined;
    }

    async tournament(ticket: ApiJsonValue): Promise<TournamentReply> {
        const reconnect = { error: 'Reconnect to Game Night.', view: null };
        if (!isApiJsonObject(ticket) || typeof ticket.lobbyId !== 'string') {
            return reconnect;
        }
        const { target, timers } = this.dependencies;
        // After a referee restart, open tournament tabs poll directly without entering the lobby again.
        if (!this.lobbies.has(ticket.lobbyId)) {
            const access = await verifyRound(target, { ...ticket, kind: 'lobby' });
            if (
                typeof access === 'number' || access.kind !== 'lobby' || this.ended || access.closesAt <= timers.nowMs()
            ) {
                return reconnect;
            }
            if (!this.lobbies.has(access.lobbyId)) {
                this.startLobby(access);
            }
        }
        if (this.lobbies.get(ticket.lobbyId)?.selected) {
            return reconnect;
        }
        const event = await readTableEvent(target, ticket);
        const lobby = event && this.getActiveLobby(event, timers.nowMs());
        return event && lobby ? lobby.tournament.respond(event, ticket) : reconnect;
    }

    publicView(event: RoomEvent.View): LiveDisplay | undefined {
        const now = this.dependencies.timers.nowMs();
        const lobby = this.getActiveLobby(event, now);
        if (!lobby) {
            return;
        }
        const tables = event.courts.map<LiveDisplay['tables'][number]>(
            ({ groupId, occurrence, capacity, availableSeats, activity }) => {
                // Release rotates the court in Rallar before the next players connect to this referee.
                const round = lobby.courts.get(groupId);
                const occupied = availableSeats < capacity && round?.config.occurrence === occurrence;
                return {
                    ...((isEventGame(activity) || activity === 'hearts') && { activity }),
                    computer: capacity === 1,
                    view: occupied ? round.publicView() : null
                };
            }
        );
        return {
            status: 'live',
            tournament: lobby.tournament.screen(),
            lobby: event.lobby,
            game: lobby.game,
            tables,
            scores: lobby.scores.toStandings(),
            now
        };
    }

    async connect(socket: TableSocket, ticket: ApiJsonValue) {
        const { target, timers } = this.dependencies;
        const access = await verifyRound(target, ticket);
        if (socket.readyState !== socketOpen) {
            return;
        }
        if (typeof access === 'number') {
            return socket.close(access);
        }
        const { lobbyId, closesAt } = access;
        if (this.ended || closesAt <= timers.nowMs()) {
            return socket.close(4004);
        }
        const lobby = this.lobbies.get(lobbyId);
        if (
            lobby &&
            (lobby.closesAt !== closesAt ||
                !lobby.selected && access.kind !== 'standings' && lobby.game !== access.game)
        ) {
            return socket.close(4001);
        }
        if (access.kind === 'standings') {
            socket.send(JSON.stringify((lobby?.scores ?? new EveningScores()).toStandings()));
            return socket.close(1000);
        }
        if (access.kind === 'lobby') {
            const active = lobby ?? this.startLobby(access);
            const { game, rotation } = active;
            socket.send(
                JSON.stringify({ game, ...(access.timed && { turnSeconds }), ...(rotation.length && { rotation }) })
            );
            return socket.close(1000);
        }

        const { groupId, occurrence } = access;
        let round = lobby?.courts.get(groupId);
        if (!lobby || !round || round.config.occurrence > occurrence || round.config.capacity !== access.capacity) {
            return socket.close(4004);
        }
        if (round.config.occurrence < occurrence) {
            round.end();
            round = new TableRound({ ...round.config, game: access.game, occurrence, interrupted: false });
            lobby.courts.set(groupId, round);
        }
        if (round.config.game !== access.game) {
            return socket.close(4001);
        }
        round.connect({ socket, ticket, access });
    }

    end() {
        this.ended = true;
        for (const lobbyId of this.lobbies.keys()) {
            this.endLobby(lobbyId);
        }
    }

    private startLobby({ lobbyId, game, timed, rotation, closesAt, courts }: LobbyAccess) {
        const { timers } = this.dependencies;
        const rounds = new Map<string, TableRound>();
        const scores = new EveningScores();
        for (const { groupId, occurrence, availableSeats, capacity, activity } of courts) {
            if (activity === 'hearts') {
                continue;
            }
            // An occupied court seen before this referee has any state may have lost a position.
            rounds.set(
                groupId,
                new TableRound({
                    ...this.dependencies,
                    scores,
                    game: isEventGame(activity) ? activity : game,
                    timed,
                    capacity,
                    occurrence,
                    interrupted: availableSeats < capacity
                })
            );
        }
        const cancelExpiry = timers.schedule(() => this.endLobby(lobbyId), closesAt - timers.nowMs());
        const lobby = {
            game,
            rotation,
            selected: courts.some((court) => !!court.activity),
            closesAt,
            courts: rounds,
            scores,
            cancelExpiry,
            tournament: new Tournament({
                lobbyId,
                closesAt,
                snapshots: this.dependencies.snapshots,
                game,
                tableCount: courts.filter((court) => court.capacity === 2).length,
                now: () => timers.nowMs()
            })
        };
        this.lobbies.set(lobbyId, lobby);
        return lobby;
    }

    private endLobby(lobbyId: string) {
        const lobby = this.lobbies.get(lobbyId);
        if (!lobby) {
            return;
        }
        this.lobbies.delete(lobbyId);
        lobby.cancelExpiry();
        for (const round of lobby.courts.values()) {
            round.end();
        }
    }
}
