import { useEffect, useRef, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import type { CompanionBond } from '../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';

interface IslandProps {
    readonly studio: Studio;
    readonly enter: () => void;
}

function landingStore() {
    return rallar.data.open<string>('landings', {
        dbName: 'fjordfall-landings',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}
async function readLanding(world: string) {
    const store = await landingStore();
    try {
        return await store.get(world);
    }
    finally {
        await store.close();
    }
}

export function isIsland(slot: FjordWorld) {
    return !slot.game && slot.terrain?.landscape === 'Archipelago' &&
        slot.objects.some((item) => item.id === 'pier-0' || item.id.startsWith('cottage-'));
}
export function IslandReturn(props: IslandProps) {
    const { worlds } = props.studio.snapshot();
    const islands = worlds.filter(isIsland);
    const [id, choose] = useState('');
    const island = islands.find((slot) => slot.id === id) ?? islands[0];
    if (!island) {
        return null;
    }
    return (
        <>
            {islands.length > 1 && (
                <label>
                    Saved island<select value={island.id} onChange={(event) => choose(event.target.value)}>
                        {islands.map((slot) => (
                            <option key={slot.id} value={slot.id}>{savedWorldName(worlds, slot)}</option>
                        ))}
                    </select>
                </label>
            )}
            <Landing key={island.id} {...props} island={island} />
        </>
    );
}

interface LandingProps extends IslandProps {
    readonly island: FjordWorld;
}

function Landing(props: LandingProps) {
    const { studio, island } = props;
    const journey = useRef<AbortController | null>(null);
    const [busy, wait] = useState(false);
    useEffect(() => () => journey.current?.abort(), []);
    const [id, choose] = useState<string>();
    const view = studio.snapshot();
    async function depart(landmark: WorldObject) {
        if (journey.current) {
            return;
        }
        const controller = new AbortController();
        journey.current = controller;
        wait(true);
        await visit(props, landmark, controller.signal);
        journey.current = null;
        wait(false);
    }
    const roster = studio.companion.snapshot();
    const friends = [roster.bond, ...roster.friends].filter((friend) => friend?.world === island.id);
    useEffect(() => {
        let active = true;
        void readLanding(island.id).then((saved) => {
            if (active) {
                choose(typeof saved === 'string' ? saved : '');
            }
        }).catch(() => {
            if (active) {
                choose('');
            }
        });
        return () => {
            active = false;
        };
    }, [island.id]);
    const target = island.objects.find((item) => item.id === id) ??
        island.objects.find((item) => item.id === 'pier-0') ?? island.objects[0];
    return (
        <Arrival
            {...{ studio, island, target, friends }}
            disabled={busy || id === undefined || !canSwitchWorld(view)}
            choose={choose}
            depart={depart}
        />
    );
}
interface ArrivalProps {
    readonly studio: Studio;
    readonly island: FjordWorld;
    readonly target: WorldObject;
    readonly friends: readonly (CompanionBond | undefined)[];
    readonly disabled: boolean;
    readonly choose: (id: string) => void;
    readonly depart: (landmark: WorldObject) => Promise<void>;
}
function Arrival({ studio, island, target, friends, disabled, choose, depart }: ArrivalProps) {
    return (
        <>
            <label>
                Arrive beside<select
                    disabled={disabled}
                    value={target.id}
                    onChange={(e) => choose(e.target.value)}
                >
                    {island.objects.map((item) => (
                        <option key={item.id} value={item.id}>
                            {friends.some((friend) => friend?.object === item.id) ? '♥ ' : ''}
                            {item.id === 'pier-0'
                                ? 'Pier'
                                : item.villagePart === 'Door'
                                ? 'My house'
                                : item.id.startsWith('exhibit-')
                                ? (item.abilities?.enabled.includes('Fly')
                                    ? 'Fly · '
                                    : item.abilities?.enabled.includes('Float')
                                    ? 'Sail · '
                                    : 'Snapshot · ') + item.name
                                : item.name}
                        </option>
                    ))}
                </select>
            </label>
            {target.id.startsWith('exhibit-') && <small>{displayLabel(studio, island, target)}</small>}
            <button
                disabled={disabled}
                onClick={() => void depart(target)}
            >
                Visit island
            </button>
        </>
    );
}

function displayLabel(studio: Studio, island: FjordWorld, target: WorldObject) {
    const view = studio.snapshot();
    if (view.world.id !== island.id) {
        return 'Snapshot · Visit to check the private link.';
    }
    const link = view.portals.find((portal) => portal.object === target.id);
    const source = view.worlds.find((world) => world.id === link?.world);
    return source
        ? 'Snapshot · Travel to ' + savedWorldName(view.worlds, source) + ' for the original.'
        : 'Snapshot · No linked world here.';
}

async function visit({ studio, island, enter }: LandingProps, target: WorldObject, signal: AbortSignal) {
    const view = studio.snapshot();
    if (studio.room || !canSwitchWorld(view)) {
        return;
    }
    if (view.world.id !== island.id) {
        await studio.files.switchWorld(island.id, { adventure: signal });
    }
    const current = studio.snapshot();
    if (signal.aborted || current.world.id !== island.id || studio.room || current.draftNotice) {
        return;
    }
    const spot = current.world.objects.find((item) => item.id === target.id);
    studio.mode('Play', spot ? { visit: spot.id, action: 'Visit' } : undefined);
    enter();
    try {
        const store = await landingStore();
        try {
            await store.set(island.id, target.id);
        }
        finally {
            await store.close();
        }
    }
    catch {
        if (studio.snapshot().world.id === island.id) {
            studio.message('Could not remember this arrival.');
        }
    }
}
