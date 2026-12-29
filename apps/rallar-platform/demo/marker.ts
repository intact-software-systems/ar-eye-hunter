import type { RallarMessage, RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { watchController } from './admission.ts';

export interface Point {
    readonly x: number;
    readonly y: number;
}

function coordinate(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}

interface PointInput {
    readonly room: GroupRef;
    readonly current: GroupSnapshot | undefined;
    readonly message: Pick<RallarMessage<Point>, 'raw' | 'senderId'>;
    readonly point: Point;
}
export function admittedPoint({ room, current, message, point }: PointInput): boolean {
    const target = readALTargetGroupRef(message.raw);
    if (
        !current || !target || !isSameGroupRef(target, room) || !isSameGroupRef(current.group, room) || !point ||
        !coordinate(point.x) || !coordinate(point.y)
    ) {
        return false;
    }
    const peer = current.activeSessions.find((session) =>
        session.sessionId === message.senderId && session.disconnectedAtEpochMs === null &&
        session.expiresAtEpochMs > Date.now()
    );
    return Boolean(
        peer &&
            current.members.some((member) =>
                member.principalId === peer.principalId && member.status === 'active' && member.role === 'member'
            )
    );
}

interface MarkerInput {
    readonly seat: TemporaryGameSeat;
    readonly end: () => void;
    readonly display: boolean;
    readonly render: (point: Point) => void;
    readonly signal: AbortSignal;
}
export function openMarker({ seat, display, render, signal, end }: MarkerInput): (point: Point) => void {
    const { roomRef } = seat;
    const channel = rallar.messages.room<Point>({
        roomRef,
        topicId: 'app.controller.marker',
        typeId: 'controller.marker.v1',
        purpose: 'live',
        access: 'members',
        publication: { cadenceMs: 50, retainNewest: 1, drain: { messages: 1, bytes: 4096 } }
    });
    let latest: Point = { x: 50, y: 50 };
    let pending: RallarMessageHandle | undefined;
    const unsubscribe = channel.onWs((point, message) => {
        if (
            display && !signal.aborted &&
            admittedPoint({ room: roomRef, current: rallar.rooms.current(), message, point })
        ) {
            render(point);
        }
    });
    let active = false;
    async function send() {
        if (!active || signal.aborted || !navigator.onLine || document.hidden) {
            return;
        }
        const room = rallar.rooms.current();
        if (
            !room || !isSameGroupRef(room.group, roomRef) ||
            !room.activeSessions.some((row) =>
                row.sessionId === rallar.session()?.sessionId && row.disconnectedAtEpochMs === null &&
                rallar.compareDeadline(row.expiresAtEpochMs) !== 'at-or-after'
            )
        ) {
            return;
        }
        const handle = await channel.sendWs(latest, { resourceId: 'marker' });
        if (signal.aborted) {
            handle.cancel();
        }
        else {
            pending = handle;
        }
    }
    // Live delivery is best effort. Only the current point survives a missed opportunity.
    const publish = () => void send().catch(() => pending?.cancel());
    if (!display) {
        watchController(seat, signal, (status) => {
            active = status === 'active';
            if (active) {
                publish();
            }
            if (status === 'ended') {
                end();
            }
        });
    }
    signal.addEventListener('abort', () => {
        unsubscribe();
        pending?.cancel();
    }, { once: true });
    render(latest);
    return (point: Point) => {
        latest = point;
        render(point);
        publish();
    };
}
