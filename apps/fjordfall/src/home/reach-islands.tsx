import { projectName } from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { secretIslands } from './secret-islands.ts';

export function ReachIslands({ studio, sky }: { studio: Studio; sky: boolean; }) {
    const view = studio.snapshot();
    const ride = view.world.objects.find((item) => item.id === 'ride');
    if (!ride) {
        return null;
    }
    async function arrive() {
        if (studio.room || !ride || studio.snapshot().world !== view.world || !canSwitchWorld(studio.snapshot())) {
            return;
        }
        const islands = secretIslands(studio.nextId(), ride.sketch);
        await studio.files.switchWorld({ ...islands, name: projectName(islands.name, view.worlds) });
        const state = studio.snapshot();
        if (!studio.room && state.world.id === islands.id && !state.draftNotice) {
            studio.mode('Play');
            studio.message('Walk into the whale for its cabin. Touch gold wheels to leave.');
        }
    }
    return (
        <button disabled={!canSwitchWorld(view)} onClick={() => void arrive()}>
            {sky ? 'Land by the upside-down garden' : 'Repair whale with ' + ride.name}
        </button>
    );
}
