import { useState } from 'react';
import { GameEditor } from '../../games/game-editor.tsx';
import { openTerrain, TerrainEditor } from '../../terrain/terrain-editor.tsx';
import type { Studio } from '../../world/studio.ts';
import { PinnedTools } from '../settings/pinned-tools.tsx';
import type { WorkspacePins } from '../settings/workspace-layout.ts';

export function BuildTools({ studio }: { studio: Studio; }) {
    const [games, showGames] = useState(false);
    const { world, mode, selected, terrainTool, multi, target, partTool } = studio.snapshot();
    const item = studio.selection;
    const objects = world.objects;

    function disabled(pin: WorkspacePins['Build'][number]) {
        if (multi || target || partTool?.gesture) {
            return true;
        }
        if (pin === 'Deselect') {
            return !item;
        }
        return (pin === 'Next object' || pin === 'Previous') && !objects.length;
    }
    function choose(pin: WorkspacePins['Build'][number]) {
        if (pin === 'Terrain' && !terrainTool) {
            openTerrain(studio);
        }
        else {
            studio.terrainTool();
        }
        showGames(pin === 'Games' && (!games || !!item));
        if (pin === 'Next object' || pin === 'Previous') {
            const current = objects.findIndex((object) => object.id === selected);
            const next = pin === 'Previous'
                ? (current <= 0 ? objects.length - 1 : current - 1)
                : (current + 1) % objects.length;
            studio.select(objects[next].id);
        }
        else {
            studio.select('');
        }
    }
    return (
        <>
            {mode === 'Build' && (
                <PinnedTools
                    mode="Build"
                    disabled={disabled}
                    choose={choose}
                    active={(pin) => pin === 'Games' ? !item && games : pin === 'Terrain' && !!terrainTool}
                />
            )}
            {!item && <GameEditor studio={studio} open={games} toggle={showGames} />}
            {!item && <TerrainEditor studio={studio} />}
        </>
    );
}
