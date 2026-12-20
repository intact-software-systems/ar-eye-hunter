import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { LibraryActions } from '../collection/library-panel.tsx';
interface PlacementActionsProps {
    readonly actions: LibraryActions;
    readonly linked: readonly WorldObject[];
    readonly locked: boolean;
    readonly review: () => void;
}

type ResidentAction = 'Visit' | 'Edit' | 'Powers' | 'Move' | 'Play';

function canShowResidentAction(studio: LibraryActions['studio'], action: ResidentAction) {
    const view = studio.snapshot();
    if (studio.room || view.world.game || view.editing || view.pending || view.testing) {
        return false;
    }
    return action === 'Visit' || (view.mode !== 'Play' && studio.unfinishedWork !== 'Build');
}

export function PlacementActions({ actions, linked, locked, review }: PlacementActionsProps) {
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
            {editable && <ResidentButton {...controls} action="Powers" disabled={editDisabled} />}
            {editable && <ResidentButton {...controls} action="Move" disabled={editDisabled} />}
            {editable && <ResidentButton {...controls} action="Play" disabled={editDisabled} />}
            {choosing && linked.length > 1 && canShowResidentAction(studio, choosing) && (
                <fieldset disabled={choosing === 'Visit' ? disabled : editDisabled}>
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
    if (action === 'Move') {
        studio.beginPlacement('move');
        if (studio.snapshot().pending?.id === (item.group ?? item.id)) {
            close();
        }
        return;
    }
    if (action === 'Play') {
        studio.playResident(item);
        if (studio.snapshot().mode === 'Play') {
            close();
        }
        return;
    }
    if (action === 'Powers') {
        await studio.editPowers();
    }
    else {
        await studio.editCreation();
    }
    const workshop = studio.snapshot();
    if (workshop.mode === 'Create' && workshop.editing?.id === item.id) {
        close();
    }
    else {
        message(workshop.notice || 'Could not open this resident. Check the world and try again.');
    }
}
