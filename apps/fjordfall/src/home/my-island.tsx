import { useState } from 'react';

import { challengeName } from '../games/creative/challenge.ts';
import { versionHeads, type LibraryVersion } from '../library/library-version.ts';
import { versionHistory } from '../library/version-history.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { projectName, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import {
    createHarbour,
    islandAdditions,
    keepsakes,
    type DisplayRole,
    type IslandLayout
} from './harbour.ts';
import { isIsland, IslandReturn } from './island-return.tsx';
import './my-island.css';

interface Exhibit {
    readonly role: DisplayRole;
    readonly home: string;
    readonly item: WorldObject;
}

interface IslandProps {
    readonly studio: Studio;
    readonly enter: () => void;
}

interface BuildIsland {
    readonly exhibits: readonly Exhibit[];
    readonly layout: IslandLayout;
    readonly expand: boolean;
}
async function openIsland(studio: Studio, { exhibits, layout, expand }: BuildIsland) {
    const view = studio.snapshot();
    if (studio.room || !canSwitchWorld(view)) {
        return false;
    }
    const drawings = exhibits.map((choice) => choice.item);
    const additions = expand ? islandAdditions(view.world, drawings, layout) : [];
    const copies = additions.filter((item) => item.id.startsWith('exhibit-'));
    if (expand && copies.length !== drawings.length) {
        studio.message('Not enough room. Remove a display and stand in Build first.');
        return false;
    }
    if (additions.some((item) => view.world.objects.some((old) => old.id === item.id))) {
        studio.message('That spot is taken. Remove the existing stage, seats or keepsake in Build first.');
        return false;
    }
    const island = expand
        ? { ...view.world, objects: [...view.world.objects, ...additions] }
        : createHarbour(studio.nextId(), drawings, layout);
    const [issue] = validateWorld(island);
    if (issue) {
        studio.message('Try another display. ' + issue);
        return false;
    }
    if (expand) {
        if (!isIsland(view.world) || !additions.length || view.pending || view.editing) {
            return false;
        }
        studio.mode('Build');
        if (!studio.commit(island)) {
            return false;
        }
    }
    else {
        await studio.files.switchWorld({ ...island, name: projectName(island.name, view.worlds) });
    }
    if (studio.room || studio.snapshot().world.id !== island.id) {
        return false;
    }
    for (const [index, choice] of exhibits.entries()) {
        const object = expand ? copies[index].id : 'exhibit-' + index;
        studio.linkPortal(object, choice.home === island.id ? '' : choice.home);
    }
    await studio.files.draftSave;
    if (studio.snapshot().world.id !== island.id) {
        return false;
    }
    if (!studio.snapshot().draftSaveFailed && exhibits.some((entry) => entry.home && entry.home !== island.id)) {
        studio.message('Play and face a display to travel to its world.');
    }
    return true;
}

export function MyIsland({ studio, enter }: IslandProps) {
    const [exhibits, arrange] = useState<Exhibit[]>([]);
    const [gift, pick] = useState<IslandLayout['keepsake']>();
    const [square, toggle] = useState(false);
    const [saving, wait] = useState(false);
    const view = studio.snapshot();
    const homes = view.worlds.filter((world) => world.objects.length && !world.game && !challengeName(world));
    const layout = { square, keepsake: gift, roles: exhibits.map((choice) => choice.role) };
    async function create(expand = false) {
        wait(true);
        if (await openIsland(studio, { exhibits, expand, layout })) {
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
            <p>Choose up to three displays. World copies can take you back to their source.</p>
            {isIsland(view.world) && (
                <button
                    disabled={saving || !canSwitchWorld(view) || !!view.editing || !!view.pending ||
                        !(square || gift || exhibits.length)}
                    onClick={() => void create(true)}
                >
                    Add to current island
                </button>
            )}
            <label>
                Keepsake<select
                    disabled={saving}
                    value={gift ?? ''}
                    onChange={(e) => pick(e.target.value as IslandLayout['keepsake'] || undefined)}
                >
                    <option value="">None</option>
                    {Object.keys(keepsakes).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <small>Display copies go with the island when shared. Travel links stay on this device.</small>
            <label className="square">
                <input
                    type="checkbox"
                    checked={square}
                    disabled={saving}
                    onChange={(e) => toggle(e.target.checked)}
                />Village square
            </label>
            {square && <small>Invite a travelling friend to the stage. Use Build to arrange homes.</small>}
            <Saves studio={studio} exhibits={exhibits} arrange={arrange} disabled={saving} />
            <Selected exhibits={exhibits} arrange={arrange} disabled={saving} />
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
            <section aria-label="Drawings">
                {home.objects.slice(0, limit).map((item) => {
                    const selected = exhibits.some((choice) => choice.home === home.id && choice.item.id === item.id);
                    return (
                        <button
                            key={item.id}
                            aria-pressed={selected}
                            disabled={disabled || selected || exhibits.length === 3}
                            aria-label={'Display ' + item.name}
                            onClick={() => arrange([...exhibits, { home: home.id, item, role: 'Gallery' }])}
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

function Selected({ exhibits, arrange, disabled }: Omit<DisplayProps, 'homes'>) {
    return (
        <>
            {exhibits.map(({ item, role }, index) => (
                <div className="row" key={index}>
                    <button
                        disabled={disabled}
                        aria-label={'Remove display ' + (index + 1)}
                        onClick={() => arrange(exhibits.filter((_, at) => at !== index))}
                    >
                        <Thumbnail fit item={item} />
                        {item.name} ×
                    </button>
                    <select
                        aria-label={'Display ' + (index + 1) + ' role'}
                        value={role}
                        disabled={disabled}
                        onChange={(e) =>
                            arrange(
                                exhibits.map((entry, at) =>
                                    at === index ? { ...entry, role: e.target.value as DisplayRole } : entry
                                )
                            )}
                    >
                        <option>Gallery</option>
                        <option>Boat</option>
                        <option>Fly</option>
                    </select>
                </div>
            ))}
        </>
    );
}

function Saves({ studio, exhibits, arrange, disabled }: Omit<DisplayProps, 'homes'> & { readonly studio: Studio; }) {
    const [choices, load] = useState<LibraryVersion[]>();
    const [notice, report] = useState('');
    async function read() {
        report('');
        const result = await studio.files.readVersions();
        result.fold(report, (versions) => load(versions.filter((entry) => entry.kind === 'Creation')));
    }
    return (
        <>
            <button disabled={disabled} onClick={() => choices ? load(undefined) : void read()}>
                {choices ? 'Hide saved creations' : 'Saved creations'}
            </button>
            {notice && <small>{notice}</small>}
            {choices && !choices.length && <small>Use Save creation in My library first.</small>}
            {choices && (
                <section aria-label="Saved versions">
                    {versionHeads(choices).map((head) =>
                        versionHistory(head, choices).reverse().map(({ id, world }, i) => {
                            const item = world.objects[0];
                            return (
                                <button
                                    key={head.id + '-' + id}
                                    disabled={disabled || exhibits.length === 3 ||
                                        exhibits.some((choice) => choice.item === item)}
                                    onClick={() => arrange([...exhibits, { home: '', item, role: 'Gallery' }])}
                                >
                                    <Thumbnail fit item={item} />
                                    {world.name} · {i + 1}
                                </button>
                            );
                        })
                    )}
                </section>
            )}
        </>
    );
}
