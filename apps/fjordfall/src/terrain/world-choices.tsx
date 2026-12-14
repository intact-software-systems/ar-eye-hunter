import { useEffect, useRef, useState } from 'react';
import type { FjordWorld } from '../world/fjord-world.ts';
import { LandscapePreview } from './landscape-preview.tsx';
import { landscapes, type Terrain } from './landscapes.ts';
import { starterTerrain, swimStarter } from './starter-terrain.ts';
import { savedWorldLabel } from './world-favourites.ts';
import { FavouriteNotice, useFavouriteWorlds, WorldStar } from './world-star.tsx';
import './world-choices.css';

const allLandscapes = landscapes.map(starterTerrain);
const swimmingLandscapes = (['Archipelago', 'Fjordfall', 'Snowlands', 'Sky Islands'] as const).map(swimStarter);

interface ChoiceProps {
    readonly label: string;
    readonly terrain?: Terrain;
    readonly disabled: boolean;
    readonly select: () => void;
    readonly water?: string;
}

function WorldChoice({ label, terrain, disabled, select, water }: ChoiceProps) {
    return (
        <button aria-label={label} onClick={select} aria-description={water} disabled={disabled}>
            {terrain && <LandscapePreview terrain={terrain} />}
            <span>{label}</span>
            {water && <small>{water}</small>}
        </button>
    );
}

interface ChoiceList {
    readonly worlds: readonly FjordWorld[];
    readonly locked: boolean;
    readonly current?: string;
    readonly open: (world: FjordWorld) => void;
    readonly create: (name: Terrain['landscape']) => void;
    readonly checkWater?: (world: FjordWorld) => boolean;
}

export function WorldChoices({ worlds, locked, current, open, create, checkWater }: ChoiceList) {
    const [filter, show] = useState('All worlds');
    const favourites = useRef<HTMLButtonElement>(null);
    const { ids, busy } = useFavouriteWorlds();
    const saved = filter === 'Favourites' ? worlds.filter((world) => ids.has(world.id)) : worlds;
    const choices = checkWater ? swimmingLandscapes : allLandscapes;
    const [water, setWater] = useState(new Map<FjordWorld, boolean>());
    useEffect(() => {
        if (!checkWater || !worlds.length) {
            return;
        }
        // Check one saved terrain per frame to keep the chooser responsive.
        let index = 0;
        let request = requestAnimationFrame(checkNext);
        const check = checkWater;
        function checkNext() {
            const world = worlds[index++];
            const clear = check(world);
            setWater((previous) => new Map(previous).set(world, clear));
            if (index < worlds.length) {
                request = requestAnimationFrame(checkNext);
            }
        }
        return () => cancelAnimationFrame(request);
    }, [worlds, checkWater]);
    function waterLabel(world: FjordWorld) {
        if (!checkWater) {
            return;
        }
        if (!water.has(world)) {
            return 'Checking water…';
        }
        return water.get(world) ? 'Clear water' : 'No clear water';
    }
    return (
        <div className="world-choices">
            {!!worlds.length && (
                <>
                    <div className="world-filters" role="group" aria-label="Show worlds">
                        {['All worlds', 'My worlds', 'Favourites'].map((name) => (
                            <button
                                key={name}
                                ref={name === 'Favourites' ? favourites : undefined}
                                aria-pressed={filter === name}
                                onClick={(event) => {
                                    event.currentTarget.closest('.world-choices')?.scrollTo(0, 0);
                                    show(name);
                                }}
                            >
                                {name}
                            </button>
                        ))}
                    </div>
                    <FavouriteNotice />
                </>
            )}
            {filter === 'All worlds' && (
                <>
                    <h3>New world</h3>
                    <section aria-label="New world">
                        {choices.map((terrain) => (
                            <WorldChoice
                                key={terrain.landscape}
                                label={checkWater && terrain.landscape === 'Fjordfall'
                                    ? 'New Fjordfall'
                                    : terrain.landscape}
                                terrain={terrain}
                                disabled={locked}
                                select={() => create(terrain.landscape)}
                            />
                        ))}
                    </section>
                </>
            )}
            {saved.length > 0 && (
                <>
                    <h3>{filter === 'Favourites' ? 'Favourite worlds' : 'My worlds'}</h3>
                    <section aria-label="My worlds">
                        {saved.map((world) => {
                            const label = savedWorldLabel(worlds, world, checkWater ? current : undefined);
                            return (
                                <div className="saved-world" key={world.id}>
                                    <WorldChoice
                                        label={label}
                                        terrain={world.terrain}
                                        disabled={(locked && current !== world.id) ||
                                            (!!checkWater && !water.get(world))}
                                        water={waterLabel(world)}
                                        select={() => open(world)}
                                    />
                                    <WorldStar
                                        id={world.id}
                                        label={label}
                                        returnFocus={filter === 'Favourites' ? favourites : undefined}
                                    />
                                </div>
                            );
                        })}
                    </section>
                </>
            )}
            {!saved.length && filter === 'Favourites' && !busy && <p>Star a world in My worlds to see it here.</p>}
        </div>
    );
}
