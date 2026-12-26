import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../packages/shared/api/exact-object-decoding.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';
import { KeyedRateLimiter } from '../../../packages/shared/cache/keyed-rate-limiter.ts';
import { LatestRepository } from '../../../packages/shared/cache/LatestRepository.ts';
import { RateLimiter } from '../../../packages/shared/resilience/rate-limiter.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import type { DisplayView, PendingDisplay } from '../src/game-night/display/display-view.ts';
import type { LiveStation } from '../src/tournament/station-view.ts';
import type { EventCourts } from './event-courts.ts';
import { isPaused } from './tournament/pilot.ts';
import type { Tournament } from './tournament/tournament.ts';
import { readTableEvent } from './verify-round.ts';

type Grant = { readonly role: 'display'; } | {
    readonly role: 'station';
    readonly station: 1 | 2;
    readonly tournament: Tournament;
};

interface PairedScreen {
    readonly status: 'paired';
    readonly grant: Grant;
    readonly lobbyId: string;
    readonly ticket: ApiJsonObject;
    readonly expiresAt: number;
}

interface PendingScreen extends PendingDisplay {
    readonly role: Grant['role'];
}

const codeLifetimeMs = 45_000;
const issuanceBurst = 128;
const revoked = { status: 'revoked' } as const;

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
    private readonly screens = new Map<string, PendingScreen | PairedScreen>();
    // One burst plus a full refill covers every code issued during a code's lifetime.
    private readonly issuedCodes = new LatestRepository<string, true>({ maxEntries: 2 * issuanceBurst });
    private readonly revokedKeys = new LatestRepository<string, true>({ maxEntries: 1024, ttlMs: 300_000 });
    private readonly attempts = new KeyedRateLimiter({ maxKeys: 512, burst: 6, refillWindowMs: 60_000 });
    private readonly reads = new KeyedRateLimiter({ maxKeys: 512, burst: 10, refillWindowMs: 5000 });
    private readonly stationActions = new KeyedRateLimiter({ maxKeys: 512, burst: 32, refillWindowMs: 5000 });
    private readonly issuance: RateLimiter;

    constructor(dependencies: ScreenPairing.Dependencies) {
        this.dependencies = dependencies;
        this.issuance = RateLimiter.initWithTs(codeLifetimeMs, issuanceBurst, dependencies.timers.nowMs());
    }

    async respond(role: Grant['role'], request: ApiJsonValue) {
        if (!isApiJsonObject(request)) {
            return { ok: false };
        }
        if (request.kind === role) {
            return this.readScreen(role, request);
        }
        if (role === 'station' && request.kind === 'exit') {
            return { ok: this.exitStation(request) };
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
            return { ok: !!courts.publicView(event) && this.approve({ role }, event, request) };
        }
        const { station } = request;
        const tournament = courts.activeTournament(event);
        if (!tournament || (station !== 1 && station !== 2)) {
            return { ok: false };
        }
        return { ok: this.approve({ role, station, tournament }, event, request) };
    }

    private exitStation(request: ApiJsonObject) {
        const { key } = request;
        if (typeof key !== 'string' || !hasExactKeys(request, ['kind', 'key'])) {
            return false;
        }
        const screen = this.screens.get(key);
        const role = screen?.status === 'paired' ? screen.grant.role : screen?.role;
        if (role !== 'station') {
            return false;
        }
        this.revoke(key, this.dependencies.timers.nowMs());
        return true;
    }

    private approve(grant: Grant, event: RoomEvent.View, request: ApiJsonObject) {
        const now = this.dependencies.timers.nowMs();
        if (request.kind === 'revoke') {
            this.revokeTarget(grant, event.lobby.groupId, now);
            return true;
        }
        if (!this.attempts.allowAt(event.principalId, now, 1)) {
            return false;
        }
        // Consume only after authorization. Parallel approvals cannot both take a pending code.
        for (const [key, screen] of this.screens) {
            if (
                screen.status !== 'pending' || screen.role !== grant.role || screen.code !== request.code ||
                now >= screen.expiresAt
            ) {
                continue;
            }
            if (grant.role === 'station' && !grant.tournament.pairStation(grant.station)) {
                return false;
            }
            const { principalId, sessionId, authorization, lobbyId } = request;
            this.screens.set(key, {
                status: 'paired',
                grant,
                lobbyId: event.lobby.groupId,
                ticket: { principalId, sessionId, authorization, lobbyId },
                expiresAt: event.closesAt
            });
            return true;
        }
        return false;
    }

    private revokeTarget(grant: Grant, lobbyId: string, now: number) {
        for (const [key, screen] of this.screens) {
            if (
                screen.status === 'paired' && screen.lobbyId === lobbyId &&
                sameTarget(grant, screen.grant)
            ) {
                this.revoke(key, now);
            }
        }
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
        if (this.revokedKeys.readAt(key, now)) {
            return revoked;
        }
        const screen = this.screens.get(key);
        if (!screen) {
            return isPaused('pairing') ? revoked : this.issue(role, key, now);
        }
        if (now >= screen.expiresAt) {
            return this.revoke(key, now);
        }
        if (screen.status === 'pending') {
            const { status, code, expiresAt } = screen;
            return screen.role === role ? { status, code, expiresAt } : revoked;
        }
        const { grant } = screen;
        if (grant.role !== role) {
            return revoked;
        }
        const budget = role === 'station' && request.command !== undefined ? this.stationActions : this.reads;
        if (!budget.allowAt(key, now, 1)) {
            return;
        }
        const event = await readTableEvent(target, screen.ticket);
        if (this.screens.get(key) !== screen) {
            return revoked;
        }
        if (!event || event.closesAt !== screen.expiresAt) {
            return this.revoke(key, timers.nowMs());
        }
        const view = grant.role === 'display'
            ? courts.publicView(event)
            : courts.activeTournament(event) === grant.tournament &&
                await grant.tournament.stationView(grant.station, request);
        if (this.screens.get(key) !== screen) {
            return revoked;
        }
        return view || this.revoke(key, timers.nowMs());
    }

    private issue(role: Grant['role'], key: string, now: number): DisplayView {
        if (!this.issuance.allowAt(now) || this.screens.size >= 512) {
            return revoked;
        }
        const code = this.dependencies.code();
        if (this.issuedCodes.readAt(code, now)) {
            return revoked;
        }
        const pending: PendingDisplay = { status: 'pending', code, expiresAt: now + codeLifetimeMs };
        this.issuedCodes.acceptAt({ key: code, value: true, nowEpochMs: now, expireAtEpochMs: pending.expiresAt });
        this.screens.set(key, { ...pending, role });
        return pending;
    }

    expire() {
        const now = this.dependencies.timers.nowMs();
        this.issuedCodes.deleteExpiredAt(now);
        for (const [key, screen] of this.screens) {
            if (screen.expiresAt <= now) {
                this.revoke(key, now);
            }
        }
    }

    private revoke(key: string, nowEpochMs: number) {
        const screen = this.screens.get(key);
        this.screens.delete(key);
        this.revokedKeys.acceptAt({ key, nowEpochMs, value: true });
        if (screen?.status === 'paired' && screen.grant.role === 'station') {
            screen.grant.tournament.revokeStation(screen.grant.station);
        }
        return revoked;
    }
}

function sameTarget(a: Grant, b: Grant) {
    return a.role === 'display'
        ? b.role === 'display'
        : b.role === 'station' && a.station === b.station && a.tournament === b.tournament;
}
