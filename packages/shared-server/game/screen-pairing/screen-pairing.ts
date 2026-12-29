import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../shared/api/room-events/room-event.ts';
import { KeyedRateLimiter } from '../../../shared/cache/keyed-rate-limiter.ts';
import type { Timers } from '../../../shared/resilience/timers.ts';

import {
    revoked,
    ScreenGrants,
    type Grant,
    type StationGrant
} from './screen-grants.ts';

export namespace ScreenPairing {
    export interface Dependencies {
        readonly timers: Timers;
        readonly onOrganizerChange: 'retain' | 'revoke';
        readEvent(ticket: ApiJsonObject): Promise<RoomEvent.View | undefined>;
        publicView(event: RoomEvent.View): object | undefined;
        station?(event: RoomEvent.View, request: ApiJsonObject): StationGrant | undefined;
        paused(): boolean;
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
        if (!isApiJsonObject(request) || (role === 'station' && !this.dependencies.station)) {
            return { ok: false };
        }
        if (request.kind === role) {
            return this.readScreen(role, request);
        }
        if (role === 'station' && request.kind === 'exit') {
            return { ok: await this.grants.exitStation(request) };
        }
        if (
            (request.kind !== 'pair' && request.kind !== 'revoke') ||
            (request.kind === 'pair' && this.dependencies.paused())
        ) {
            return { ok: false };
        }
        const { readEvent, publicView, station } = this.dependencies;
        const event = await readEvent(request);
        if (!event?.isOrganizer) {
            return { ok: false };
        }
        if (role === 'display') {
            return { ok: !!publicView(event) && await this.grants.approve({ role }, event, request) };
        }
        const grant = station?.(event, request);
        return { ok: !!grant && await this.grants.approve(grant, event, request) };
    }

    private async readScreen(
        role: Grant['role'],
        request: ApiJsonObject
    ) {
        const { key } = request;
        if (
            typeof key !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)
        ) {
            return revoked;
        }
        const { timers, readEvent, publicView } = this.dependencies;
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
        const event = await readEvent(screen.ticket);
        if (!this.grants.isCurrent(key, screen)) {
            return revoked;
        }
        if (
            !event || event.closesAt !== screen.expiresAt || timers.nowMs() >= screen.expiresAt ||
            (!event.isOrganizer && this.dependencies.onOrganizerChange !== 'retain')
        ) {
            return this.grants.revoke(key, timers.nowMs());
        }
        const view = grant.role === 'display'
            ? publicView(event)
            : await grant.read(event, request);
        if (!this.grants.isCurrent(key, screen)) {
            return revoked;
        }
        return (timers.nowMs() < screen.expiresAt && view) || this.grants.revoke(key, timers.nowMs());
    }
}
