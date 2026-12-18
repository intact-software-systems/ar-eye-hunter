import { useState } from 'react';

import { challengeName } from '../games/creative/challenge.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { projectName, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { createHarbour, exhibitId } from './harbour.ts';
import { IslandReturn } from './island-return.tsx';
import './my-island.css';

interface Exhibit {
    readonly home: string;
    readonly item: WorldObject;
}

interface IslandProps {
    readonly studio: Studio;
    readonly enter: () => void;
}

export async function openIsland(studio: Studio, exhibits: readonly Exhibit[]) {
    const view = studio.snapshot();
    if (studio.room || !canSwitchWorld(view)) {
        return false;
    }
    const island = createHarbour(studio.nextId(), exhibits.map((choice) => choice.item));
    const [issue] = validateWorld(island);
    if (issue) {
        studio.message('Try another display. ' + issue);
        return false;
    }
    await studio.files.switchWorld({ ...island, name: projectName(island.name, view.worlds) });
    if (studio.room || studio.snapshot().world.id !== island.id) {
        return false;
    }
    for (const [index, choice] of exhibits.entries()) {
        studio.linkPortal(exhibitId(index), choice.home);
    }
    await studio.files.draftSave;
    if (studio.snapshot().world.id !== island.id) {
        return false;
    }
    if (!studio.snapshot().draftSaveFailed && exhibits.length) {
        studio.message('Play and face a display to travel to its world.');
    }
    return true;
}

export function MyIsland({ studio, enter }: IslandProps) {
    const [exhibits, arrange] = useState<Exhibit[]>([]);
    const [saving, wait] = useState(false);
    const view = studio.snapshot();
    const homes = view.worlds.filter((world) => world.objects.length && !world.game && !challengeName(world));
    async function create() {
        wait(true);
        if (await openIsland(studio, exhibits)) {
            enter();
        }
        wait(false);
    }

    return (
        <div className="world-choices island-builder">
            <div className="row">
                <strong>My island</strong>
                <button disabled={saving || !canSwitchWorld(view)} onClick={() => void create()}>Create island</button>
            </div>
            <IslandReturn studio={studio} enter={enter} />
            <p>Build a new harbour. Pick up to three drawings to visit their worlds in Play.</p>
            <small>Display copies go with the island when shared. Travel links stay on this device.</small>
            {view.notice && <p role="alert">{view.notice}</p>}
            {homes.length > 0 && (
                <Displays key={homes[0].id} homes={homes} exhibits={exhibits} arrange={arrange} disabled={saving} />
            )}
        </div>
    );
}

interface DisplayProps {
    readonly homes: readonly FjordWorld[];
    readonly exhibits: readonly Exhibit[];
    readonly arrange: (choices: Exhibit[]) => void;
    readonly disabled: boolean;
}

function Displays({ homes, exhibits, arrange, disabled }: DisplayProps) {
    const [id, pick] = useState(homes[0].id);
    const home = homes.find((slot) => slot.id === id) ?? homes[0];
    const [limit, expand] = useState(12);
    return (
        <>
            <label>
                Drawings from<select
                    value={home.id}
                    disabled={disabled}
                    onChange={(event) => {
                        pick(event.target.value);
                        expand(12);
                    }}
                >
                    {homes.map((slot) => <option key={slot.id} value={slot.id}>{savedWorldName(homes, slot)}</option>)}
                </select>
            </label>
            <div className="row" aria-label="Island displays">
                {exhibits.map(({ item }, index) => (
                    <button
                        key={index}
                        disabled={disabled}
                        aria-label={'Remove display ' + (index + 1)}
                        onClick={() => arrange(exhibits.filter((_, at) => at !== index))}
                    >
                        <Thumbnail fit item={item} />
                        {index + 1} ×
                    </button>
                ))}
            </div>
            <section aria-label="Drawings">
                {home.objects.slice(0, limit).map((item) => {
                    const selected = exhibits.some((choice) => choice.home === home.id && choice.item.id === item.id);
                    return (
                        <button
                            key={item.id}
                            aria-pressed={selected}
                            disabled={disabled || selected || exhibits.length === 3}
                            aria-label={'Display ' + item.name}
                            onClick={() => arrange([...exhibits, { home: home.id, item }])}
                        >
                            <Thumbnail fit item={item} />
                            {item.name}
                        </button>
                    );
                })}
            </section>
            {home.objects.length > limit && <button onClick={() => expand(limit + 12)}>More drawings</button>}
        </>
    );
}
