import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedRateLimiter } from '../../../packages/shared/cache/keyed-rate-limiter.ts';
import { LatestRepository } from '../../../packages/shared/cache/LatestRepository.ts';
import { RateLimiter } from '../../../packages/shared/resilience/rate-limiter.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import type { DisplayView, PendingDisplay } from '../src/game-night/display/display-view.ts';
import type { EventCourts } from './event-courts.ts';
import { readTableEvent } from './verify-round.ts';

interface PairedScreen {
    readonly status: 'paired';
    readonly lobbyId: string;
    readonly ticket: ApiJsonObject;
    readonly expiresAt: number;
}

interface PairingDependencies {
    readonly timers: Timers;
    readonly target: string;
    readonly courts: EventCourts;
    code(): string;
}

const codeLifetimeMs = 45_000;
const issuanceBurst = 128;
const revoked = { status: 'revoked' } as const;

/** A display owns only its random key. Approval attaches the organizer's evidence in referee memory. */
export class DisplayPairing {
    private readonly dependencies: PairingDependencies;
    private readonly screens = new Map<string, PendingDisplay | PairedScreen>();
    // One burst plus a full refill covers every code issued during a code's lifetime.
    private readonly issuedCodes = new LatestRepository<string, true>({ maxEntries: 2 * issuanceBurst });
    private readonly revokedKeys = new LatestRepository<string, true>({ maxEntries: 1024, ttlMs: 300_000 });
    private readonly attempts = new KeyedRateLimiter({ maxKeys: 512, burst: 6, refillWindowMs: 60_000 });
    private readonly reads = new KeyedRateLimiter({ maxKeys: 512, burst: 10, refillWindowMs: 5000 });
    private readonly issuance: RateLimiter;

    constructor(dependencies: PairingDependencies) {
        this.dependencies = dependencies;
        this.issuance = RateLimiter.initWithTs(codeLifetimeMs, issuanceBurst, dependencies.timers.nowMs());
    }

    async respond(request: ApiJsonValue): Promise<DisplayView | { readonly ok: boolean; }> {
        if (!isApiJsonObject(request)) {
            return { ok: false };
        }
        if (request.kind === 'display') {
            return this.readScreen(request.key);
        }
        if (request.kind !== 'pair' && request.kind !== 'revoke') {
            return { ok: false };
        }
        const event = await readTableEvent(this.dependencies.target, request);
        if (!event?.isOrganizer || !this.dependencies.courts.publicView(event)) {
            return { ok: false };
        }
        const now = this.dependencies.timers.nowMs();
        if (request.kind === 'revoke') {
            for (const [key, screen] of this.screens) {
                if (screen.status === 'paired' && screen.lobbyId === event.lobby.groupId) {
                    this.revoke(key, now);
                }
            }
            return { ok: true };
        }
        if (!this.attempts.allowAt(event.principalId, now, 1)) {
            return { ok: false };
        }
        // Consume only after authorization. Parallel approvals cannot both take a pending code.
        for (const [key, screen] of this.screens) {
            if (screen.status === 'pending' && screen.code === request.code && now < screen.expiresAt) {
                const { principalId, sessionId, authorization, lobbyId } = request;
                this.screens.set(key, {
                    status: 'paired',
                    lobbyId: event.lobby.groupId,
                    ticket: { principalId, sessionId, authorization, lobbyId },
                    expiresAt: event.closesAt
                });
                return { ok: true };
            }
        }
        return { ok: false };
    }

    private async readScreen(key: ApiJsonValue): Promise<DisplayView> {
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
            return this.issue(key, now);
        }
        if (now >= screen.expiresAt) {
            return this.revoke(key, now);
        }
        if (screen.status === 'pending') {
            return screen;
        }
        if (!this.reads.allowAt(key, now, 1)) {
            return revoked;
        }
        const event = await readTableEvent(target, screen.ticket);
        if (this.screens.get(key) !== screen) {
            return revoked;
        }
        const view = event && event.closesAt === screen.expiresAt && courts.publicView(event);
        return view || this.revoke(key, timers.nowMs());
    }

    private issue(key: string, now: number): DisplayView {
        if (!this.issuance.allowAt(now) || this.screens.size >= 512) {
            return revoked;
        }
        const code = this.dependencies.code();
        if (this.issuedCodes.readAt(code, now)) {
            return revoked;
        }
        const pending: PendingDisplay = { status: 'pending', code, expiresAt: now + codeLifetimeMs };
        this.issuedCodes.acceptAt({ key: code, value: true, nowEpochMs: now, expireAtEpochMs: pending.expiresAt });
        this.screens.set(key, pending);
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
        this.screens.delete(key);
        this.revokedKeys.acceptAt({ key, nowEpochMs, value: true });
        return revoked;
    }
}
