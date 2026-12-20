import { useRef } from 'react';

import { GameEditor } from '../../games/editor/game-editor.tsx';
import { openTerrain, TerrainEditor } from '../../terrain/terrain-editor.tsx';
import type { Studio } from '../../world/studio.ts';
import { PinnedTools } from '../settings/pinned-tools.tsx';
import type { WorkspacePins } from '../settings/workspace-layout.ts';
import './build-tools.css';

const intents = ['My creations', 'Nature', 'Games', 'Bring to life', 'Machines', 'Rules'] as const;
export type BuildIntent = typeof intents[number];

interface BuildToolsProps {
    readonly studio: Studio;
    readonly intent: BuildIntent;
    readonly chooseIntent: (intent: BuildIntent) => void;
}

export function BuildTools({ studio, intent, chooseIntent }: BuildToolsProps) {
    const { mode, multi, terrainTool } = studio.snapshot();
    const item = studio.selection;
    const landscape = useRef<HTMLButtonElement>(null);
    function done() {
        studio.terrainTool();
        landscape.current?.focus({ preventScroll: true });
    }

    function open(intent: BuildIntent) {
        if (intent === 'Nature') {
            if (!terrainTool) {
                openTerrain(studio);
            }
            chooseIntent('My creations');
        }
        else {
            studio.terrainTool();
            chooseIntent(intent);
        }
        if (item) {
            studio.select('');
        }
    }

    return (
        <>
            {terrainTool && !multi && !item && <TerrainEditor studio={studio} done={done} />}
            {mode === 'Build' && <BuildPins studio={studio} intent={intent} chooseIntent={open} />}
            {!item && !multi && (
                <>
                    <div className="build-intents" role="group" aria-label="Build tools">
                        {intents.map((name) => (
                            <button
                                ref={name === 'Nature' ? landscape : undefined}
                                key={name}
                                aria-pressed={intent === name}
                                onClick={() => open(name)}
                            >
                                {name}
                                {intent === name && <span aria-hidden="true">✓</span>}
                            </button>
                        ))}
                    </div>
                    {intent === 'Games' && <GameEditor studio={studio} close={() => open('My creations')} />}
                    {intent === 'Bring to life' && (
                        <small>Choose who moves. For a friend’s home, open Play → My companion → Decorate house.</small>
                    )}
                    {intent === 'Machines' && <small>Choose a creation to fit a motor or hinge.</small>}
                    {intent === 'Rules' && <small>Choose a creation to add a rule or switch.</small>}
                </>
            )}
        </>
    );
}

function BuildPins({ studio, intent, chooseIntent }: BuildToolsProps) {
    const { world, selected, multi, target, partTool } = studio.snapshot();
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
        if (pin === 'Games' || pin === 'Terrain') {
            const destination = pin === 'Games' ? 'Games' : 'Nature';
            chooseIntent(!item && intent === destination ? 'My creations' : destination);
        }
        else if (pin === 'Deselect') {
            studio.select('');
        }
        else {
            studio.terrainTool();
            const current = objects.findIndex((object) => object.id === selected);
            const next = pin === 'Previous'
                ? (current <= 0 ? objects.length - 1 : current - 1)
                : (current + 1) % objects.length;
            studio.select(objects[next].id);
        }
    }

    return (
        <PinnedTools
            mode="Build"
            disabled={disabled}
            choose={choose}
            active={(pin) => !item && (pin === 'Terrain' ? intent === 'Nature' : pin === intent)}
        />
    );
}
