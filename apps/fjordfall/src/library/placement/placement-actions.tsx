import { useState } from 'react';

import { targetLabel } from '../../rules/rule-sentence.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld, portalLabel } from '../../world/studio-view.ts';
import type { LibraryActions } from '../collection/library-panel.tsx';

interface PlacementActionsProps {
    readonly actions: LibraryActions;
    readonly linked: readonly WorldObject[];
    readonly locked: boolean;
    readonly review: () => void;
}

interface ResidentControlsProps {
    readonly actions: LibraryActions;
    readonly item: WorldObject;
    readonly multiple: boolean;
    readonly locked: boolean;
    readonly destination: string;
}

type ResidentAction = 'Visit' | 'Edit' | 'Powers' | 'Move' | 'Play';

export function PlacementActions({ actions, linked, locked, review }: PlacementActionsProps) {
    const { studio } = actions;
    const view = studio.snapshot();
    const destination = portalLabel(view.world, view.worlds);
    const [expanded, setExpanded] = useState(false);
    const multiple = linked.length > 1;
    const available = canShowResidentAction(studio, 'Visit');
    return (
        <section>
            {available && multiple && (
                <button
                    className={expanded ? undefined : 'primary'}
                    disabled={!canSwitchWorld(view)}
                    aria-expanded={expanded}
                    onClick={(event) => {
                        const button = event.currentTarget;
                        setExpanded(!expanded);
                        requestAnimationFrame(() => button.scrollIntoView({ block: expanded ? 'nearest' : 'start' }));
                    }}
                >
                    {expanded ? 'Hide residents' : 'Choose resident'} in {destination}
                </button>
            )}
            {available && (!multiple || expanded) &&
                linked.map((item) => (
                    <ResidentControls
                        key={item.id}
                        {...{ actions, item, multiple, locked, destination }}
                    />
                ))}
            {view.mode === 'Play'
                ? <small>Choose Edit world to place a copy or change placements.</small>
                : <button disabled={locked || !!view.editing} onClick={review}>Review placements</button>}
        </section>
    );
}

function ResidentControls({ actions, item, multiple, locked, destination }: ResidentControlsProps) {
    const { studio } = actions;
    const { label, separateView } = studio.resolveResidentPlay(item);
    const editable = canShowResidentAction(studio, 'Edit');
    const view = studio.snapshot();
    const primary = multiple ? undefined : 'primary';
    return (
        <fieldset disabled={!canSwitchWorld(view)} className="library-resident">
            <legend>
                <Thumbnail item={item} fit />
                {targetLabel(item.id, item, view.world.objects)} in {destination}
                {multiple && (
                    <>
                        <br />
                        Height {Number((item.height ?? 0).toFixed(1))} m · ({item.x.toFixed(1)}, {item.z.toFixed(1)})
                    </>
                )}
            </legend>
            <div className="library-actions">
                {editable && (
                    <button
                        className={primary}
                        disabled={locked}
                        onClick={() => void openResident(actions, item, 'Play')}
                    >
                        {label}
                    </button>
                )}
                {(separateView || !editable) && (
                    <button
                        className={editable ? undefined : primary}
                        aria-label={separateView ? 'Watch in ' + destination : label}
                        onClick={() => void openResident(actions, item, 'Visit')}
                    >
                        {separateView ? 'Watch' : label}
                    </button>
                )}
            </div>
            {editable && (
                <div className="library-actions">
                    {(['Edit', 'Powers', 'Move'] as const).map((action) => (
                        <button
                            key={action}
                            aria-label={action + ' in ' + destination}
                            disabled={locked}
                            onClick={() => void openResident(actions, item, action)}
                        >
                            {action}
                        </button>
                    ))}
                </div>
            )}
        </fieldset>
    );
}

function canShowResidentAction(studio: LibraryActions['studio'], action: ResidentAction) {
    const view = studio.snapshot();
    if (studio.room || view.world.game || view.editing || view.pending || view.testing) {
        return false;
    }
    return action === 'Visit' || (view.mode !== 'Play' && studio.unfinishedWork !== 'Build');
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
