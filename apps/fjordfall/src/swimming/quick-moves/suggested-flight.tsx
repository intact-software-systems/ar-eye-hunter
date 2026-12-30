import { useState } from 'react';

import { proposeTravel } from '../../abilities/travel/travel-design.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { releaseCreation } from '../../world/release-creation.ts';
import { prepareLaunch } from '../../world/release/launch.ts';
import type { QuickMovesProps } from './propose-moves.ts';

export function SuggestedFlight(props: QuickMovesProps) {
    const { studio } = props;
    // Prepare once on entering Create. Editing retires this offer instead of searching on every stroke.
    const [flight] = useState(() => proposeFlight(props));
    const view = studio.snapshot();
    if (
        !flight || view.draft !== flight.source || view.world !== flight.destination ||
        view.mode !== 'Create' || studio.room || view.editing || view.pending || view.revision ||
        view.target || view.testing || view.partTool || view.draftNotice
    ) {
        return null;
    }
    const locked = view.busy || studio.savingPlacement || view.draftSaving || view.status !== 'Saved';
    return (
        <button
            className="suggested-flight"
            aria-description="Fly an editable copy with removable wings. Your original stays in Create."
            disabled={locked}
            onClick={() => void releaseCreation(studio, flight)}
        >
            <span className="flight-title">
                <span role="img" aria-label="Drawing">
                    <Thumbnail item={flight.source} fit />
                </span>
                Save &amp; fly copy
            </span>
            <small>in {flight.destination.name}</small>
        </button>
    );
}

function proposeFlight({ studio, source }: QuickMovesProps) {
    const { world, draftSource, draftCopyOf } = studio.snapshot();
    if (
        studio.room || studio.canUndo || studio.canRedo ||
        world.terrain || world.game || world.objects.length || world.name !== 'Fjordfall' ||
        draftSource !== world.sketch || draftCopyOf || source.libraryVersion || source.abilities ||
        source.travelDesign || source.parts || source.behavior || source.swim || source.swimDesign ||
        source.rules.length
    ) {
        return;
    }
    const model = proposeTravel(world, source, 'Fly');
    if (typeof model === 'string') {
        return;
    }
    const trial = prepareLaunch({ source: model, kind: 'Bird', destination: world, nextId: studio.nextId });
    if (typeof trial !== 'string' && 'world' in trial) {
        return { ...trial, source, model, play: true };
    }
}
