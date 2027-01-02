import { randomInt } from 'node:crypto';

import { ScreenPairing } from '../../../packages/shared-server/game/screen-pairing/screen-pairing.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../packages/shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import type { CourtReceipt } from '../../../packages/shared/api/room-events/court-receipt.ts';
import { decodeRoomEventView } from '../../../packages/shared/api/room-events/decode-room-event-view.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';
import { KeyedRateLimiter } from '../../../packages/shared/cache/keyed-rate-limiter.ts';
import { LatestRepository } from '../../../packages/shared/cache/LatestRepository.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';

import { isNightCourt, type activityNames } from '../night-activities.ts';

import { isReaction, type Reaction } from '../reactions.ts';

export interface NightTile {
    readonly activity: keyof typeof activityNames;
    readonly round: number;
    readonly seats: number;
    readonly capacity: number;
    readonly result: CourtReceipt['trust'] | null;
}

export interface NightDisplay {
    readonly status: 'live';
    readonly tiles: readonly NightTile[];
    readonly burst?: { readonly id: string; readonly reaction: Reaction | 'arrival'; };
}

const scope = { applicationId: 'rallar-game-night', workspaceId: 'default' };

export function createNightDisplay(target: string) {
    const timers = createDefaultBackgroundTimers();
    const bursts = new LatestRepository<string, NightDisplay['burst']>({
        maxEntries: 512,
        ttlMs: 3000,
        evictsPerWindow: 0
    });
    const limit = new KeyedRateLimiter({ maxKeys: 2048, burst: 3, refillWindowMs: 4500 });
    const pairing = new ScreenPairing({
        onOrganizerChange: 'revoke',
        timers,
        code: () => String(randomInt(100000, 1000000)),
        paused: () => false,
        readEvent: (ticket) => readNightEvent(target, ticket),
        publicView(event) {
            const display = toNightDisplay(event);
            const burst = bursts.readAt(event.lobby.groupId, timers.nowMs());
            return display && burst ? { ...display, burst } : display;
        }
    });
    async function react(request: ApiJsonObject) {
        const { reaction } = request;
        if (!isReaction(reaction) && reaction !== 'arrival') {
            return { ok: false };
        }
        const event = await readNightEvent(target, request);
        if (
            !event || (reaction === 'arrival' && !event.isOrganizer) ||
            !limit.allowAt(event.principalId, timers.nowMs(), 1)
        ) {
            return { ok: false };
        }
        bursts.acceptAt({
            key: event.lobby.groupId,
            value: { id: crypto.randomUUID(), reaction },
            nowEpochMs: timers.nowMs()
        });
        return { ok: true };
    }
    return {
        expire: () => pairing.expire(),
        respond(role: 'display', request: ApiJsonValue) {
            return isApiJsonObject(request) && request.kind === 'react'
                ? react(request)
                : pairing.respond(role, request);
        }
    };
}

function toNightDisplay(event: RoomEvent.View): NightDisplay | undefined {
    const tiles: NightTile[] = [];
    for (const { activity, occurrence, capacity, availableSeats, accepted } of event.courts) {
        if (isNightCourt(activity, capacity)) {
            tiles.push({
                activity,
                round: occurrence,
                seats: capacity - availableSeats,
                capacity,
                result: accepted ?? null
            });
        }
    }
    return tiles.length ? { status: 'live', tiles } : undefined;
}

async function readNightEvent(target: string, ticket: ApiJsonObject) {
    const { lobbyId, principalId, authorization, sessionId } = ticket;
    if (
        typeof lobbyId !== 'string' || !validateRallarRouteId(lobbyId).ok ||
        typeof principalId !== 'string' || !validateRallarRouteId(principalId).ok ||
        typeof sessionId !== 'string' || !validateRallarRouteId(sessionId).ok ||
        typeof authorization !== 'string' || !authorization.startsWith('Bearer ')
    ) {
        return;
    }

    const groups = target + '/api/state/apps/' + scope.applicationId + '/workspaces/' + scope.workspaceId + '/groups/';
    const response = await fetch(groups + encodeURIComponent(lobbyId) + '/event', {
        headers: { authorization, 'x-client-id': principalId },
        redirect: 'manual',
        signal: AbortSignal.timeout(4000)
    });
    if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 429 || response.status >= 500) {
            throw new Error('Game Night unavailable');
        }
        return;
    }
    const event = decodeRoomEventView(await response.json());
    if (
        event.principalId === principalId && isSameGroupRef(event.lobby, { ...scope, groupId: lobbyId }) &&
        !event.closed
    ) {
        return event;
    }
}

interface DisplaySocket {
    readonly readyState: number;
    once(event: 'close' | 'error', handler: () => void): void;
    once(event: 'message', handler: (frame: { toString(): string; }) => void): void;
    send(message: string): void;
    close(code?: number): void;
    terminate(): void;
}

export function connectDisplay(ws: DisplaySocket, display: ReturnType<typeof createNightDisplay>) {
    const timeout = setTimeout(() => ws.terminate(), 6000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('error', () => ws.terminate());
    ws.once('message', (frame) => reply(ws, display, frame.toString()));
}

async function reply(ws: DisplaySocket, display: ReturnType<typeof createNightDisplay>, frame: string) {
    try {
        const response = await display.respond('display', JSON.parse(frame));
        if (ws.readyState === 1) {
            if (!response) {
                return ws.close(1013);
            }
            ws.send(JSON.stringify(response));
            ws.close();
        }
    }
    catch {
        ws.close(1011);
    }
}
