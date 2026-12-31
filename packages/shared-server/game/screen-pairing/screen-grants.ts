import type { ApiJsonObject } from '../../../shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../shared/api/exact-object-decoding.ts';
import type { PendingDisplay } from '../../../shared/api/room-events/pending-display.ts';
import type { RoomEvent } from '../../../shared/api/room-events/room-event.ts';
import { KeyedRateLimiter } from '../../../shared/cache/keyed-rate-limiter.ts';
import { LatestRepository } from '../../../shared/cache/LatestRepository.ts';
import { RateLimiter } from '../../../shared/resilience/rate-limiter.ts';
import type { Timers } from '../../../shared/resilience/timers.ts';

export interface StationGrant {
    readonly role: 'station';
    readonly station: number;
    readonly owner: object;
    pair(): boolean;
    revoke(): Promise<void>;
    read(event: RoomEvent.View, request: ApiJsonObject): Promise<object | undefined>;
}

export type Grant = { readonly role: 'display'; } | StationGrant;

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
export const revoked = { status: 'revoked' } as const;

export namespace ScreenGrants {
    export interface Dependencies {
        readonly timers: Timers;
        code(): string;
        paused(): boolean;
    }
}

export class ScreenGrants {
    private readonly dependencies: ScreenGrants.Dependencies;
    private readonly screens = new Map<string, PendingScreen | PairedScreen>();
    // One burst plus a full refill covers every code issued during a code's lifetime.
    private readonly issuedCodes = new LatestRepository<string, true>({ maxEntries: 2 * issuanceBurst });
    private readonly revokedKeys = new LatestRepository<string, true>({ maxEntries: 1024, ttlMs: 300_000 });
    private readonly attempts = new KeyedRateLimiter({ maxKeys: 512, burst: 6, refillWindowMs: 60_000 });
    private readonly issuance: RateLimiter;

    constructor(dependencies: ScreenGrants.Dependencies) {
        this.dependencies = dependencies;
        this.issuance = RateLimiter.initWithTs(codeLifetimeMs, issuanceBurst, dependencies.timers.nowMs());
    }

    async exitStation(request: ApiJsonObject) {
        const { key } = request;
        if (typeof key !== 'string' || !hasExactKeys(request, ['kind', 'key'])) {
            return false;
        }
        const screen = this.screens.get(key);
        const role = screen?.status === 'paired' ? screen.grant.role : screen?.role;
        if (role !== 'station') {
            return false;
        }
        await this.revoke(key, this.dependencies.timers.nowMs());
        return true;
    }

    async approve(grant: Grant, event: RoomEvent.View, request: ApiJsonObject) {
        const now = this.dependencies.timers.nowMs();
        if (request.kind === 'revoke') {
            await this.revokeTarget(grant, event.lobby.groupId, now);
            return true;
        }
        if (now >= event.closesAt || !this.attempts.allowAt(event.principalId, now, 1)) {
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
            if (grant.role === 'station' && !grant.pair()) {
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

    private async revokeTarget(grant: Grant, lobbyId: string, now: number) {
        for (const [key, screen] of [...this.screens]) {
            if (
                screen.status === 'paired' && screen.lobbyId === lobbyId &&
                sameTarget(grant, screen.grant)
            ) {
                await this.revoke(key, now);
            }
        }
    }

    isCurrent(key: string, screen: PairedScreen) {
        return this.screens.get(key) === screen;
    }

    lookup(role: Grant['role'], key: string, now: number): PendingDisplay | PairedScreen | typeof revoked {
        if (this.revokedKeys.readAt(key, now)) {
            return revoked;
        }
        const screen = this.screens.get(key);
        if (!screen) {
            return this.dependencies.paused() ? revoked : this.issue(role, key, now);
        }
        if (now >= screen.expiresAt) {
            return this.forget(key, now);
        }
        if (screen.status === 'pending') {
            const { status, code, expiresAt } = screen;
            return screen.role === role ? { status, code, expiresAt } : revoked;
        }

        return screen.grant.role === role ? screen : revoked;
    }

    private issue(role: Grant['role'], key: string, now: number): PendingDisplay | typeof revoked {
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
                this.forget(key, now);
            }
        }
    }

    private forget(key: string, nowEpochMs: number) {
        this.screens.delete(key);
        this.revokedKeys.acceptAt({ key, nowEpochMs, value: true });
        return revoked;
    }

    async revoke(key: string, nowEpochMs: number) {
        const screen = this.screens.get(key);
        this.forget(key, nowEpochMs);
        if (screen?.status === 'paired' && screen.grant.role === 'station') {
            await screen.grant.revoke();
        }
        return revoked;
    }
}

function sameTarget(a: Grant, b: Grant) {
    return a.role === 'display'
        ? b.role === 'display'
        : b.role === 'station' && a.station === b.station && a.owner === b.owner;
}
