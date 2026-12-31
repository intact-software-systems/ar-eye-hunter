import type { RoomSession } from '../room-session.ts';
import type {
    Signal
} from './room-protocol.ts';

export function receiveSignal(room: RoomSession, sender: string, data: Signal) {
    // The host's heartbeat is how a guest that lost the room returns to it.
    if (room.closed || room.offline && !(room.returning && data.kind === 'pulse')) {
        return;
    }
    if (data.kind === 'announcement') {
        if (!room.host && sender === room.identity.director && data.round === room.round) {
            room.signals.display(data);
        }
        return;
    }
    if (data.kind === 'quick') {
        if (
            room.host && data.round === room.round && (!room.play || data.cell === -1) &&
            room.access.admit(sender, !!room.play)
        ) {
            room.signals.relay(sender, data);
        }
        return;
    }
    if (data.kind === 'presence') {
        if (room.host) {
            room.presence.admitGuest(sender);
        }
        return;
    }
    if (data.kind === 'refused') {
        if (sender === room.identity.director) {
            room.lose();
        }
        return;
    }
    if (data.kind === 'cursor' && !('cell' in data)) {
        return room.pointers.receive(sender, data);
    }
    if (room.host && !room.access.admit(sender, !!room.play)) {
        return;
    }
    if (data.kind === 'lease-live') {
        return room.leases.receive(sender, data);
    }
    if (data.kind === 'cursor') {
        return room.pointers.receive(sender, data);
    }
    // The server can refuse a pulse beside play. A snapshot of this round proves as well that the host is there.
    if (data.kind === 'snapshot' && data.round === room.round && sender === room.identity.director) {
        room.presence.lastPulse = performance.now();
    }
    if (data.kind !== 'pulse') {
        return room.play?.signal(sender, data);
    }
    room.presence.receivePulse(sender, data);
}
