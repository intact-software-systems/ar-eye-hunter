import { randomInt } from 'node:crypto';

import { ScreenPairing } from '../../../packages/shared-server/game/screen-pairing/screen-pairing.ts';
import type { ApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../packages/shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { decodeRoomEventView } from '../../../packages/shared/api/room-events/decode-room-event-view.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';

import { isNightCourt, type activityNames } from '../night-activities.ts';

export interface NightTile {
    readonly activity: keyof typeof activityNames;
    readonly round: number;
    readonly seats: number;
    readonly capacity: number;
    readonly finished: boolean;
}

export interface NightDisplay {
    readonly status: 'live';
    readonly tiles: readonly NightTile[];
}

const scope = { applicationId: 'rallar-game-night', workspaceId: 'default' };

export function createNightDisplay(target: string) {
    return new ScreenPairing({
        onOrganizerChange: 'revoke',
        timers: createDefaultBackgroundTimers(),
        code: () => String(randomInt(100000, 1000000)),
        paused: () => false,
        readEvent: (ticket) => readNightEvent(target, ticket),
        publicView: toNightDisplay
    });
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
                finished: accepted === true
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

export function connectDisplay(ws: DisplaySocket, display: ScreenPairing) {
    const timeout = setTimeout(() => ws.terminate(), 6000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('error', () => ws.terminate());
    ws.once('message', (frame) => reply(ws, display, frame.toString()));
}

async function reply(ws: DisplaySocket, display: ScreenPairing, frame: string) {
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
