import { useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import {
    proposeGait,
    proposeTravel,
    travelPairs,
    withGait,
    withTravelPart,
    type Gait,
    type TravelControl
} from './travel-design.ts';
import { travelParts } from './travel-parts.ts';

export interface TravelWorkshopProps {
    readonly originalRoute?: string;
    readonly studio: Studio;
    readonly source: WorldObject;
    readonly name: TravelControl | Gait;
    readonly back?: () => void;
    readonly cancel: () => void;
}

export function useTravelDraft({ studio, source, name, back, cancel }: TravelWorkshopProps) {
    const view = studio.snapshot();
    const [original] = useState(source);
    const [editing] = useState(view.editing);
    const [model, setModel] = useState(() => {
        if (name !== 'Fly' && name !== 'Drive') {
            return proposeGait(view.world, original, name);
        }
        const pair = travelPairs[name];
        // Parts explicitly adds gear even when the ability is already enabled without it.
        const base = !back && !original.travelDesign?.[pair]
            ? withTravelPart(original, pair, travelParts[pair])
            : original;
        return proposeTravel(view.world, base, name);
    });
    const [error, report] = useState('');
    const stale = studio.room || view.mode !== 'Create' || view.draft !== original || view.pending ||
        view.revision || view.testing || view.outline || view.partTool?.gesture ||
        (back ? view.editing : view.editing !== editing);
    const busy = view.busy || studio.savingPlacement || view.draftSaving || view.status === 'Saving';
    const locked = !!stale || busy || view.status !== 'Saved';
    function change(next: WorldObject) {
        const gait = original.travelDesign?.gait;
        if (!back && name === 'Drive' && gait && !next.travelDesign?.wheels) {
            setModel(withGait(next, gait));
            return;
        }
        setModel(next);
    }
    function keep() {
        if (locked || typeof model === 'string' || studio.selection !== original) {
            return;
        }
        if (studio.update(model)) {
            cancel();
        }
        else {
            report(studio.snapshot().notice || 'Could not save this design.');
        }
    }
    return { view, original, model, change, keep, error, stale, busy, locked };
}
