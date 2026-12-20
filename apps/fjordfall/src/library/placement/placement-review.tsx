import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { LibraryActions } from '../collection/library-panel.tsx';
import type { LibraryVersion } from '../library-version.ts';
import { previewUpdates } from './preview-updates.ts';

interface ReviewProps {
    readonly actions: LibraryActions;
    readonly entries: LibraryVersion[];
    readonly linked: WorldObject[];
    readonly locked: boolean;
}
export function PlacementReview({ actions, entries, locked, linked }: ReviewProps) {
    const [selected, select] = useState<string[]>();
    const { studio, close, message } = actions;
    const { world, editing } = studio.snapshot();
    const head = entries[0];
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
        const next = detach ? detachPlacements(world, selected) : preview?.world;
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

function detachPlacements(world: FjordWorld, selected: readonly string[]) {
    const objects = world.objects.map((item) => {
        if (!selected.includes(item.id)) {
            return item;
        }
        const { libraryVersion, ...independent } = item;
        return independent;
    });
    return { ...world, objects };
}

interface PlacementActionsProps {
    readonly actions: LibraryActions;
    readonly linked: readonly WorldObject[];
    readonly locked: boolean;
    readonly review: () => void;
}

type ResidentAction = 'Visit' | 'Edit';

function canShowResidentAction(studio: LibraryActions['studio'], action: ResidentAction) {
    const view = studio.snapshot();
    if (studio.room || view.world.game || view.editing || view.pending || view.testing) {
        return false;
    }
    return action === 'Visit' || (view.mode !== 'Play' && studio.unfinishedWork !== 'Build');
}

function PlacementActions({ actions, linked, locked, review }: PlacementActionsProps) {
    const { studio } = actions;
    const view = studio.snapshot();
    const { world, editing } = view;
    const [choosing, choose] = useState<ResidentAction>();
    const available = canShowResidentAction(studio, 'Visit');
    const editable = canShowResidentAction(studio, 'Edit');
    const disabled = !canSwitchWorld(view);
    const editDisabled = disabled || locked;
    const controls = { actions, linked, choosing, choose };
    return (
        <div className="library-actions">
            {available && <ResidentButton {...controls} action="Visit" disabled={disabled} />}
            {editable && <ResidentButton {...controls} action="Edit" disabled={editDisabled} />}
            {choosing && linked.length > 1 && canShowResidentAction(studio, choosing) && (
                <fieldset disabled={choosing === 'Edit' ? editDisabled : disabled}>
                    <legend>{choosing} in {world.name}</legend>
                    {linked.map((item, index) => (
                        <button
                            key={item.id}
                            onClick={() => void openResident(actions, item, choosing)}
                        >
                            <Thumbnail item={item} fit />
                            {index + 1} · {item.name} · ({item.x.toFixed(1)}, {item.z.toFixed(1)})
                        </button>
                    ))}
                </fieldset>
            )}
            {view.mode === 'Play'
                ? <small>Choose Edit world to place a copy or change placements.</small>
                : <button disabled={locked || !!editing} onClick={review}>Review placements</button>}
        </div>
    );
}

interface ResidentButtonProps {
    readonly actions: LibraryActions;
    readonly linked: readonly WorldObject[];
    readonly choosing: ResidentAction | undefined;
    readonly choose: (action: ResidentAction | undefined) => void;
    readonly action: ResidentAction;
    readonly disabled: boolean;
}

function ResidentButton({ actions, linked, choosing, choose, action, disabled }: ResidentButtonProps) {
    if (linked.length === 1) {
        return (
            <button
                className="primary"
                disabled={disabled}
                onClick={() => void openResident(actions, linked[0], action)}
            >
                {action} in {actions.studio.snapshot().world.name}
            </button>
        );
    }
    return (
        <button
            className="primary"
            disabled={disabled}
            aria-expanded={choosing === action}
            onClick={(event) => {
                const button = event.currentTarget;
                choose(choosing === action ? undefined : action);
                if (choosing !== action) {
                    requestAnimationFrame(() => button.scrollIntoView({ block: 'start' }));
                }
            }}
        >
            Choose who to {action.toLowerCase()}
        </button>
    );
}

async function openResident({ studio, close, message }: LibraryActions, item: WorldObject, action: ResidentAction) {
    const view = studio.snapshot();
    if (!canShowResidentAction(studio, action) || !canSwitchWorld(view) || !view.world.objects.includes(item)) {
        return;
    }
    if (action === 'Visit') {
        studio.mode('Play', { visit: item.id, action: 'Visit' });
        if (studio.snapshot().mode === 'Play') {
            close();
        }
        return;
    }
    studio.mode('Build');
    const build = studio.snapshot();
    if (build.mode !== 'Build' || build.pending) {
        return;
    }
    studio.select(item.id);
    await studio.editCreation();
    const workshop = studio.snapshot();
    if (workshop.mode === 'Create' && workshop.editing?.id === item.id) {
        close();
    }
    else {
        message(workshop.notice || 'Could not open this resident. Check the world and try again.');
    }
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
