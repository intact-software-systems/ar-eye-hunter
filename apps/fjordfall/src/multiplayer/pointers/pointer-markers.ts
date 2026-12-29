import { type FaceMarker } from '../channels/room-protocol.ts';
import type { RoomPointers } from './room-pointers.ts';

export const lifetime = 1800;
export function displayMarkers(pointers: RoomPointers, markers: readonly FaceMarker[], now: number) {
    const current = new Set<string>();
    for (const marker of markers) {
        const remaining = Math.min(lifetime, marker.stamp + lifetime - now);
        if (remaining <= 0 || marker.artist === pointers.own || !pointers.visibility.exposed(marker.hit)) {
            continue;
        }
        current.add(marker.artist);
        pointers.replace(marker.artist, marker, remaining);
    }
    for (const sender of pointers.peers.keys()) {
        if (!current.has(sender)) {
            pointers.removeFace(sender);
        }
    }
}
export function pruneMarkers(pointers: RoomPointers) {
    let activeFace = false;
    for (const [sender, { position }] of pointers.peers) {
        if (!('hit' in position)) {
            continue;
        }
        if (
            pointers.host
                ? pointers.visibility.allowed(sender, position.hit)
                : pointers.visibility.exposed(position.hit)
        ) {
            activeFace = true;
        }
        else {
            pointers.removeFace(sender);
        }
    }
    return activeFace;
}
