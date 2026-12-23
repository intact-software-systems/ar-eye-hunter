import { WebSocket } from 'ws';

import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import { TableRound } from './table-round.ts';
import { verifyRound } from './verify-round.ts';

export namespace EventCourts {
    export interface Dependencies {
        readonly target: string;
        readonly timers: Timers;
        readonly newMatchId: () => string;
    }
    export interface Court {
        readonly round: TableRound;
        readonly cancelExpiry: () => void;
    }
}

export class EventCourts {
    private readonly courts = new Map<string, EventCourts.Court>();
    private readonly dependencies: EventCourts.Dependencies;

    constructor(dependencies: EventCourts.Dependencies) {
        this.dependencies = dependencies;
    }

    async connect(socket: WebSocket, ticket: ApiJsonValue) {
        const { target, timers, newMatchId } = this.dependencies;
        const access = await verifyRound(target, ticket);
        if (socket.readyState !== WebSocket.OPEN) {
            return;
        }
        if (typeof access === 'number') {
            return socket.close(access);
        }
        const { lobbyId, groupId, occurrence, closesAt } = access;
        const key = JSON.stringify([lobbyId, groupId]);
        const court = this.courts.get(key);
        if (court && court.round.config.occurrence > occurrence || closesAt <= timers.nowMs()) {
            return socket.close(4004);
        }
        if (court?.round.config.occurrence === occurrence) {
            return court.round.connect({ socket, ticket, access });
        }
        court?.cancelExpiry();
        court?.round.end();

        const round = new TableRound({ target, occurrence, newMatchId });
        const cancelExpiry = timers.schedule(() => {
            round.end();
            this.courts.delete(key);
        }, closesAt - timers.nowMs());
        this.courts.set(key, { round, cancelExpiry });
        round.connect({ socket, ticket, access });
    }

    end() {
        for (const court of this.courts.values()) {
            court.cancelExpiry();
            court.round.end();
        }
        this.courts.clear();
    }
}
