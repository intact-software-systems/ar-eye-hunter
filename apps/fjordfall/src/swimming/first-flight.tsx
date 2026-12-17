import { useId, useState } from 'react';

import { AbilityIcon } from '../abilities/ability-icon.tsx';
import { proposeTravel } from '../abilities/travel-design.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { createLaunchWorld } from '../world/launch/launch-studio.tsx';
import { releaseCreation, type Destination } from '../world/release-creation.ts';
import { prepareLaunch, type Launch } from '../world/release/launch.ts';
import type { Studio } from '../world/studio.ts';

import './first-flight.css';

interface FlightProps {
    readonly studio: Studio;
    readonly source: WorldObject;
}

interface FlightOffer {
    readonly origin: FjordWorld;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly destination: Destination;
    readonly trial: Launch;
}

export function FirstFlight({ studio, source: draft }: FlightProps) {
    const description = useId();
    const [offer] = useState(() => proposeFlight(studio, draft));
    const view = studio.snapshot();
    if (!offer || studio.room || view.mode !== 'Create' || view.editing) {
        return null;
    }
    const { source, model, destination, trial } = offer;
    const stale = view.draft !== source || view.world !== offer.origin || view.pending ||
        view.revision || view.testing || view.outline || view.partTool?.gesture;
    const busy = view.busy || studio.savingPlacement || view.draftSaving || view.status === 'Saving';
    const locked = !!stale || busy || view.status !== 'Saved';
    function fly() {
        if (!locked) {
            void releaseCreation(studio, {
                source,
                model,
                destination,
                world: trial.world,
                item: trial.item,
                play: true
            });
        }
    }
    return (
        <div className="first-flight">
            <button className="primary" aria-describedby={description} disabled={locked} onClick={fly}>
                <AbilityIcon name="Fly" />Fly now
            </button>
            <small id={description}>
                Editable copy {model.travelDesign?.wings ? 'with removable wings ' : ''}
                in {typeof destination === 'string' && 'a new world · '}
                <strong>{trial.world.name}</strong>
            </small>
            {view.notice && <small role="status">{view.notice}</small>}
        </div>
    );
}

function proposeFlight(studio: Studio, source: WorldObject): FlightOffer | undefined {
    const { world } = studio.snapshot();
    const model = proposeTravel(world, source, 'Fly');
    if (typeof model === 'string') {
        return;
    }
    const bird = { source: model, kind: 'Bird' as const, nextId: studio.nextId };
    const here = prepareLaunch({ ...bird, destination: world });
    if (typeof here !== 'string' && 'world' in here) {
        return { origin: world, source, model, destination: world, trial: here };
    }
    const destination = 'Sky Islands';
    const trial = prepareLaunch({ ...bird, destination: createLaunchWorld(studio, destination) });
    if (typeof trial !== 'string' && 'world' in trial) {
        return { origin: world, source, model, destination, trial };
    }
}
