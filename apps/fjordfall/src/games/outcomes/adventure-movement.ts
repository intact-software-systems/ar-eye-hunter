import { type Participant } from '../../play/participant.ts';
import { type PlayObject } from '../../play/play-object.ts';

export function near(player: Participant, target: PlayObject) {
    const point = player.driver?.box ?? player.pedestrian;
    const height = player.driver?.elevation ?? player.floor + player.altitude;
    return Math.abs(height - target.elevation) < 1.2 &&
        Math.hypot(point.x - target.box.x, point.z - target.box.z) < 1.25;
}

export function move(actor: PlayObject, point: { x: number; z: number; }, height: number) {
    actor.box = { ...actor.box, x: point.x, z: point.z };
    actor.altitude = height - actor.floor - actor.placementHeight;
}
