import { useState } from 'react';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';

import type { LibraryActions } from '../collection/library-panel.tsx';
import type { LibraryVersion } from '../library-version.ts';
import { previewUpdates } from './preview-updates.ts';

interface ReviewProps {
    readonly actions: LibraryActions;
    readonly entries: LibraryVersion[];
    readonly locked: boolean;
}
export function PlacementReview({ actions, entries, locked }: ReviewProps) {
    const [selected, select] = useState<string[]>();
    const { studio, close, message } = actions;
    const { world, editing } = studio.snapshot();
    const head = entries[0];
    if (studio.room || !(head.kind === 'Draft' || head.kind === 'Creation')) {
        return null;
    }
    const linked = world.objects.filter((item) => entries.some((version) => version.id === item.libraryVersion));
    if (!linked.length) {
        return null;
    }
    if (!selected) {
        return <PlacementActions actions={actions} linked={linked} locked={locked} review={() => select([])} />;
    }
    const preview = selected.length
        ? previewUpdates({ world, versions: entries, target: head, ids: selected })
        : undefined;
    function apply(detach: boolean) {
        if (!selected?.length || studio.room || studio.snapshot().world !== world) {
            return;
        }
        const next = detach
            ? {
                ...world,
                objects: world.objects.map((item) => {
                    if (!selected.includes(item.id)) {
                        return item;
                    }
                    const { libraryVersion, ...independent } = item;
                    return independent;
                })
            }
            : preview?.world;
        if (!next) {
            return;
        }
        if (!studio.commit(next)) {
            message(studio.snapshot().notice || 'The world changed. Review the placements again.');
            return;
        }
        studio.mode('Build');
        select(undefined);
        close();
    }
    return (
        <PlacementOptions
            {...{ world, entries, linked, selected, select, head, preview, locked: locked || !!editing, apply }}
        />
    );
}

interface PlacementActionsProps {
    readonly actions: LibraryActions;
    readonly linked: readonly WorldObject[];
    readonly locked: boolean;
    readonly review: () => void;
}

function PlacementActions({ actions, linked, locked, review }: PlacementActionsProps) {
    const { studio, close } = actions;
    const view = studio.snapshot();
    const { world, editing } = view;
    const visit = !world.game && linked.length === 1 && !editing && !view.pending && !view.testing;
    const canVisit = canSwitchWorld(view);
    function showPlacement() {
        studio.mode('Play', { visit: linked[0].id, action: 'Visit' });
        if (studio.snapshot().mode === 'Play') {
            close();
        }
    }
    return (
        <>
            {visit
                ? (
                    <button
                        className={view.mode === 'Play' && canVisit ? 'primary' : undefined}
                        disabled={!canVisit}
                        onClick={showPlacement}
                    >
                        Visit in {world.name}
                    </button>
                )
                : <small>{linked.length} placed in {world.name}</small>}
            {view.mode === 'Play'
                ? <small>Choose Edit world to place a copy or change placements.</small>
                : <button disabled={locked || !!editing} onClick={review}>Review placements</button>}
        </>
    );
}

interface PlacementOptionsProps {
    readonly world: FjordWorld;
    readonly entries: LibraryVersion[];
    readonly linked: WorldObject[];
    readonly selected: string[];
    readonly select: React.Dispatch<React.SetStateAction<string[] | undefined>>;
    readonly head: LibraryVersion;
    readonly preview: ReturnType<typeof previewUpdates> | undefined;
    readonly locked: boolean;
    readonly apply: (detach: boolean) => void;
}
function PlacementOptions(
    { world, entries, linked, selected, select, head, preview, locked, apply }: PlacementOptionsProps
) {
    return (
        <>
            <fieldset className="placement-review" disabled={locked}>
                <legend>Placements in {world.name}</legend>
                <small>
                    Update blocks, finishes, surface effects, parts and animation to version{' '}
                    {entries.length}. Keep positions, paths, settings and links.
                </small>
                {linked.map((item) => {
                    const index = entries.findIndex((v) => v.id === item.libraryVersion);
                    return (
                        <label key={item.id}>
                            <input
                                type="checkbox"
                                checked={selected.includes(item.id)}
                                onChange={(event) =>
                                    select(
                                        event.target.checked
                                            ? [...selected, item.id]
                                            : selected.filter((id) => id !== item.id)
                                    )}
                            />
                            {item.name} · ({item.x.toFixed(1)}, {item.z.toFixed(1)}) · v{entries.length - index}
                            {index > 0
                                ? ' · ' + item.sketch.depth + ' → ' + head.world.objects[0].sketch.depth + ' deep'
                                : ' · current'}
                        </label>
                    );
                })}
                <button
                    onClick={() => select(linked.map((item) => item.id))}
                >
                    Select all placements
                </button>
                {preview?.issues.map((issue, i) => <small key={i} className="warning">{issue}</small>)}
                {preview?.world && (
                    <small>
                        {preview.world.objects.filter((item, i) => item !== world.objects[i]).length}{' '}
                        to update · Undo reverses the whole update.
                    </small>
                )}
                <button className="primary" disabled={!preview?.world} onClick={() => apply(false)}>
                    Update selected
                </button>
                <button disabled={!selected.length} onClick={() => apply(true)}>Detach selected</button>
                <small>Detach keeps these copies as they are and removes the library link.</small>
                <button onClick={() => select(undefined)}>Cancel update</button>
            </fieldset>
        </>
    );
}
