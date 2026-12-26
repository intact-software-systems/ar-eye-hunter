import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../packages/shared/api/api-json-value.ts';
import { KeyedRateLimiter } from '../../../packages/shared/cache/keyed-rate-limiter.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import type { DisplayView } from '../src/game-night/display/display-view.ts';
import type { LiveStation } from '../src/tournament/station-view.ts';
import type { EventCourts } from './event-courts.ts';
import { revoked, ScreenGrants, type Grant } from './screen-grants.ts';
import { isPaused } from './tournament/pilot.ts';
import { readTableEvent } from './verify-round.ts';

export namespace ScreenPairing {
    export interface Dependencies {
        readonly timers: Timers;
        readonly target: string;
        readonly courts: EventCourts;
        code(): string;
    }
}

/** The screen owns only its random key. The referee keeps organizer evidence and binds each key and code to one role. */
export class ScreenPairing {
    private readonly dependencies: ScreenPairing.Dependencies;
    private readonly grants: ScreenGrants;
    private readonly reads = new KeyedRateLimiter({ maxKeys: 512, burst: 10, refillWindowMs: 5000 });
    private readonly stationActions = new KeyedRateLimiter({ maxKeys: 512, burst: 32, refillWindowMs: 5000 });

    constructor(dependencies: ScreenPairing.Dependencies) {
        this.dependencies = dependencies;
        this.grants = new ScreenGrants(dependencies);
    }

    expire() {
        this.grants.expire();
    }

    async respond(role: Grant['role'], request: ApiJsonValue) {
        if (!isApiJsonObject(request)) {
            return { ok: false };
        }
        if (request.kind === role) {
            return this.readScreen(role, request);
        }
        if (role === 'station' && request.kind === 'exit') {
            return { ok: await this.grants.exitStation(request) };
        }
        if (
            (request.kind !== 'pair' && request.kind !== 'revoke') || (request.kind === 'pair' && isPaused('pairing'))
        ) {
            return { ok: false };
        }
        const { target, courts } = this.dependencies;
        const event = await readTableEvent(target, request);
        if (!event?.isOrganizer) {
            return { ok: false };
        }
        if (role === 'display') {
            return { ok: !!courts.publicView(event) && await this.grants.approve({ role }, event, request) };
        }
        const { station } = request;
        const tournament = courts.activeTournament(event);
        if (!tournament || (station !== 1 && station !== 2)) {
            return { ok: false };
        }
        return { ok: await this.grants.approve({ role, station, tournament }, event, request) };
    }

    private async readScreen(
        role: Grant['role'],
        request: ApiJsonObject
    ): Promise<DisplayView | LiveStation | undefined> {
        const { key } = request;
        if (
            typeof key !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)
        ) {
            return revoked;
        }
        const { timers, target, courts } = this.dependencies;
        const now = timers.nowMs();
        const screen = this.grants.lookup(role, key, now);
        if (screen.status !== 'paired') {
            return screen;
        }
        const { grant } = screen;
        const budget = role === 'station' && request.command !== undefined ? this.stationActions : this.reads;
        if (!budget.allowAt(key, now, 1)) {
            return;
        }
        const event = await readTableEvent(target, screen.ticket);
        if (!this.grants.isCurrent(key, screen)) {
            return revoked;
        }
        if (!event || event.closesAt !== screen.expiresAt) {
            return this.grants.revoke(key, timers.nowMs());
        }
        const view = grant.role === 'display'
            ? courts.publicView(event)
            : courts.activeTournament(event) === grant.tournament &&
                await grant.tournament.stationView(grant.station, request);
        if (!this.grants.isCurrent(key, screen)) {
            return revoked;
        }
        return view || this.grants.revoke(key, timers.nowMs());
    }
}
