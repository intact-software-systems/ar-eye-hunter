import { projectedRadius } from '../../world/geometry/footprint.ts';
import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayFrame } from '../solo-play.ts';
import { computeChaseOffset } from './compute-chase-offset.ts';

// Ease back from the bank far enough to include the drawing on a portrait screen.
// Let the walker take control as soon as they leave the approach or turn away.
export function workshopView(player: Participant, space: PlaySpace): PlayFrame['camera'] | undefined {
    const { x, z, y } = player.eyes;
    const { yaw, pitch, aspect } = player;
    if (player.driver || player.held || player.thirdPerson || aspect >= .8 || z <= 5 || z >= 15) {
        return;
    }
    const village = space.terrain?.seed === 174 && space.terrain.landscape === 'Fjordfall' &&
        space.objects.some((o) => o.item.id === 'market' || o.item.id === 'doorstep');
    const mill = space.terrain?.seed === 715 && space.objects.some((o) => o.item.id === 'wheel');
    if (!village && !mill) {
        return;
    }
    const offPath = mill ? Math.max(0, Math.abs(x) - 1) : x;
    const approach = Math.max(0, 1 - Math.hypot(offPath, z - 10) / 5) * Math.max(0, Math.cos(yaw));
    const width = Math.min(1, (.8 - aspect) / .32);
    const slope = village ? .85 : .5;
    // A visitor spawns beside the host. Centre both views on the gap between
    // the rotor's left edge and the wheel without changing walking direction.
    const rotor = mill && space.objects.find((object) => object.item.id === 'invention')?.box;
    const extra = rotor ? Math.max(0, Math.min(2, -rotor.x + projectedRadius(rotor, 0) - 1.4)) : 0;
    const distance = village ? 4 : 3 + extra * 2.1;
    const retreat = mill ? yaw - Math.atan2(x + extra * .32, distance) : yaw;
    const offset = computeChaseOffset({
        origin: player.eyes,
        yaw: retreat,
        distance: distance * approach * width,
        slope,
        continuous: true,
        subject: undefined,
        objects: space.objects,
        terrain: space.terrain
    });
    return {
        x: x + Math.sin(retreat) * offset,
        y: y + offset * slope,
        z: z + Math.cos(retreat) * offset,
        pitch: Math.max(-1.45, pitch - offset * (village ? .03 : .025)),
        yaw
    };
}
