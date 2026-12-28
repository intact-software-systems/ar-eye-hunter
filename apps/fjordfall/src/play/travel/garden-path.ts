import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';

// The marked walk has two parallel surfaces. Keep the collision path on
// the road and mirror its height for first-person walkers on the underside.
export function gardenPath(player: Participant, space: PlaySpace, tick?: number) {
    const { x, z } = player.pedestrian;
    if (player.driver || player.held || x < 5 || x >= 8 || z < -5 || z > 7 || !space.terrain) {
        return false;
    }
    const lamp = space.objects.find((object) =>
        object.item.id === 'garden-lamp' && object.box.x === 7.2 && object.box.z === 4.7
    );
    if (!lamp || lamp.broken) {
        return false;
    }
    if (z >= 4) {
        if (tick !== undefined) {
            player.hint(
                lamp.lit
                    ? 'Flip on · Third person keeps you upright'
                    : 'Light the wheel to flip · Walk past to stay upright',
                tick
            );
        }
        return false;
    }
    const column = [Math.floor(x), 4, Math.floor(z)];
    const roof = space.terrain.edits[column.join(',')];
    return lamp.lit && !player.thirdPerson && player.floor === 0 && (roof === 'Wood' || roof === 'Grass');
}
