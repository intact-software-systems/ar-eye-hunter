import {
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { savedWorldLabel } from './favourites/world-favourites.ts';
import {
    FavouriteNotice,
    useFavouriteWorlds,
    WorldStar
} from './favourites/world-star.tsx';
import { LandscapePreview } from './landscape-preview.tsx';
import { landscapes, type Terrain } from './landscapes.ts';
import { MeetResidents, ResidentPortrait } from './resident-choice.tsx';
import { residentFor, type ResidentName } from './residents.ts';
import { resolveSaveIdentity, useSaveRoster } from './save-identity.ts';
import { starterTerrain, swimStarter } from './starter-terrain.ts';
import './world-choices.css';

const allLandscapes = landscapes.map(starterTerrain);
const swimmingLandscapes = (['Archipelago', 'Fjordfall', 'Snowlands', 'Sky Islands'] as const).map(swimStarter);

interface ChoiceProps {
    readonly identity?: ReturnType<typeof resolveSaveIdentity>;
    readonly neighbour?: ResidentName;
    readonly label: string;
    readonly terrain?: Terrain;
    readonly disabled: boolean;
    readonly select: () => void;
    readonly current?: boolean;
    readonly water?: string;
}

interface ChoiceList {
    readonly studio: Studio;
    readonly children?: ReactNode;
    readonly residentChoice?: { readonly busy: boolean; readonly meet: boolean; };
    readonly worlds: readonly FjordWorld[];
    readonly locked: boolean;
    readonly current?: string;
    readonly open: (world: FjordWorld) => void;
    readonly create: (name: Terrain['landscape']) => void;
    readonly checkWater?: (world: FjordWorld) => boolean;
    readonly chooseArea?: (world: FjordWorld) => void;
}

export function WorldChoices(props: ChoiceList) {
    const { worlds, checkWater } = props;
    const [filter, show] = useState('All worlds');
    const favourites = useRef<HTMLButtonElement>(null);
    const { ids, busy } = useFavouriteWorlds();
    const saved = filter === 'Favourites' ? worlds.filter((world) => ids.has(world.id)) : worlds;
    const water = useWaterChecks(worlds, checkWater);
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
            {filter === 'All worlds' && props.children}
            {!!saved.length && (
                <>
                    <h3>{filter === 'Favourites' ? 'Favourite worlds' : 'My worlds'}</h3>
                    <section aria-label="My worlds">
                        {saved.map((world) => (
                            <SavedChoice
                                key={world.id}
                                choices={props}
                                world={world}
                                clear={water.get(world)}
                                returnFocus={filter === 'Favourites' ? favourites : undefined}
                            />
                        ))}
                    </section>
                </>
            )}
            {filter === 'All worlds' && <NewWorlds {...props} />}
            {!saved.length && filter === 'Favourites' && !busy && <p>Star a world in My worlds to see it here.</p>}
        </div>
    );
}

interface SavedChoiceProps {
    readonly choices: ChoiceList;
    readonly world: FjordWorld;
    readonly clear: boolean | undefined;
    readonly returnFocus?: React.RefObject<HTMLButtonElement | null>;
}

function SavedChoice({ choices, world, clear, returnFocus }: SavedChoiceProps) {
    const { worlds, checkWater, current, locked, open, chooseArea } = choices;
    const identity = resolveSaveIdentity(world, useSaveRoster(choices.studio));
    const label = savedWorldLabel(worlds, world, checkWater ? current : undefined);
    const disabled = locked && (current !== world.id || !!checkWater);
    const water = clear === undefined ? 'Checking water…' : clear ? 'Clear water' : 'No clear water';
    return (
        <div className="saved-world">
            <WorldChoice
                identity={identity}
                current={!checkWater && world.id === current}
                label={label}
                terrain={world.terrain}
                disabled={disabled || (!!checkWater && !clear)}
                water={checkWater ? water : undefined}
                select={() => open(world)}
            />
            <WorldStar id={world.id} label={label} returnFocus={returnFocus} />
            {chooseArea && world.terrain && (
                <button
                    className="choose-area"
                    aria-label={'Choose area in ' + label}
                    disabled={disabled}
                    onClick={() => chooseArea(world)}
                >
                    Choose area
                </button>
            )}
        </div>
    );
}

function WorldChoice({ identity, label, terrain, disabled, select, water, neighbour, current }: ChoiceProps) {
    return (
        <button
            aria-label={label}
            aria-current={current || undefined}
            onClick={select}
            aria-description={neighbour
                ? 'Meet ' + neighbour
                : [identity?.label, water].filter(Boolean).join(' · ') || undefined}
            disabled={disabled}
        >
            {identity
                ? (
                    <div className="save-preview">
                        <Thumbnail item={identity.item} fit />
                        <small className="save-badge">{identity.label}</small>
                    </div>
                )
                : terrain && <LandscapePreview terrain={terrain} />}
            {current && <small>Current world</small>}
            <span>{label}</span>
            {neighbour && (
                <small className="resident-tag">
                    <ResidentPortrait name={neighbour} /> {neighbour}
                </small>
            )}
            {water && <small>{water}</small>}
        </button>
    );
}

function useWaterChecks(worlds: readonly FjordWorld[], checkWater: ChoiceList['checkWater']) {
    const [water, setWater] = useState(new Map<FjordWorld, boolean>());
    useEffect(() => {
        if (!checkWater || !worlds.length) {
            return;
        }
        // Check one saved terrain per frame to keep the chooser responsive.
        let index = 0;
        const check = checkWater;
        function checkNext() {
            const world = worlds[index++];
            const clear = check(world);
            setWater((previous) => new Map(previous).set(world, clear));
            if (index < worlds.length) {
                request = requestAnimationFrame(checkNext);
            }
        }
        let request = requestAnimationFrame(checkNext);
        return () => cancelAnimationFrame(request);
    }, [worlds, checkWater]);
    return water;
}

function NewWorlds({ checkWater, locked, create, residentChoice }: ChoiceList) {
    const choices = checkWater ? swimmingLandscapes : allLandscapes;
    return (
        <>
            <h3>New world</h3>
            {residentChoice && <MeetResidents />}
            <section aria-label="New world">
                {choices.map((terrain) => {
                    const neighbour = residentFor(terrain);
                    const { landscape } = terrain;
                    return (
                        <WorldChoice
                            key={landscape}
                            label={checkWater && landscape === 'Fjordfall' ? 'New Fjordfall' : landscape}
                            terrain={terrain}
                            neighbour={residentChoice?.meet ? neighbour : undefined}
                            disabled={locked || (!!neighbour && !!residentChoice?.busy)}
                            select={() => create(landscape)}
                        />
                    );
                })}
            </section>
        </>
    );
}
