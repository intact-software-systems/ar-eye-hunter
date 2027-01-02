import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';
import { scheduleAtDeadline } from '../../../packages/shared/resilience/timing/schedule-at-deadline.ts';

import { TableRound } from './table-round.ts';
import { socketOpen, type TableSocket } from './table-socket.ts';
import { verifyDestination } from './verify-destination.ts';

export namespace DestinationRounds {
    export interface Dependencies {
        readonly target: string;
        readonly timers: Timers;
        readonly random: () => number;
        readonly newMatchId: () => string;
    }

    export interface Court {
        readonly round: TableRound;
        readonly closesAt: number;
        readonly lobbyId: string;
        readonly courtId: string;
        readonly cancelExpiry: () => void;
    }
}

export class DestinationRounds {
    private readonly courts = new Map<string, DestinationRounds.Court>();
    private readonly dependencies: DestinationRounds.Dependencies;
    private ended = false;

    constructor(dependencies: DestinationRounds.Dependencies) {
        this.dependencies = dependencies;
    }

    async connect(socket: TableSocket, ticket: ApiJsonValue) {
        const { target, timers } = this.dependencies;
        const access = await verifyDestination(target, ticket, () => timers.nowMs());
        if (socket.readyState !== socketOpen) {
            return;
        }
        if (typeof access === 'number') {
            return socket.close(access);
        }

        const { groupId, lobbyId, courtId, game, occurrence, closesAt, capacity } = access;
        const court = this.courts.get(groupId);
        if (this.ended || closesAt <= timers.nowMs() || access.reconnect && !court?.round.canResume()) {
            return socket.close(4004);
        }
        if (court) {
            if (
                court.closesAt !== closesAt || court.lobbyId !== lobbyId || court.courtId !== courtId ||
                court.round.config.game !== game || court.round.config.occurrence !== occurrence
            ) {
                return socket.close(4001);
            }
            return court.round.connect({ socket, ticket, access });
        }
        const round = new TableRound({
            ...this.dependencies,
            game,
            occurrence,
            capacity,
            timed: false,
            interrupted: false,
            scores: undefined
        });
        const cancelExpiry = scheduleAtDeadline(timers, closesAt, () => this.endCourt(groupId));
        this.courts.set(groupId, { round, closesAt, lobbyId, courtId, cancelExpiry });
        round.connect({ socket, ticket, access });
    }

    end() {
        this.ended = true;
        for (const groupId of this.courts.keys()) {
            this.endCourt(groupId);
        }
    }

    private endCourt(groupId: string) {
        const court = this.courts.get(groupId);
        this.courts.delete(groupId);
        court?.cancelExpiry();
        court?.round.end();
    }
}
