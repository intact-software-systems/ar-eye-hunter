import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { releaseCreation, type Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import type { swimTrial } from './prepare-island.ts';
import { ReleaseControls } from './release-position.tsx';
import { SwimPath } from './swim-path.tsx';
import type { useWorkshopNavigation } from './workshop/use-workshop-navigation.ts';

interface SwimReleaseProps {
    readonly clearParked: () => void;
    readonly trial: ReturnType<typeof swimTrial>;
    readonly studio: Studio;
    readonly source: WorldObject;
    readonly item: WorldObject;
    readonly destination: Destination;
    readonly routes: ReturnType<typeof useWorkshopNavigation>['routes'];
    readonly chooseArea: (area: FjordWorld) => void;
    readonly drawingLoop: boolean;
    readonly setDrawingLoop: (drawing: boolean) => void;
}

export function SwimRelease(
    { trial, studio, source, item, clearParked, destination, routes, chooseArea, drawingLoop, setDrawingLoop }:
        SwimReleaseProps
) {
    if (!trial) {
        return;
    }
    const { world, fish, history, size, issue } = trial;
    const view = studio.snapshot();
    const disabled = !!issue || view.busy || view.status !== 'Saved' || view.draftSaving || !!studio.room;
    function release(play: boolean | 'Become') {
        void releaseCreation(studio, { destination, world, source, model: item, item: fish, play }).then(() => {
            if (studio.snapshot().world.objects.some((entry) => entry.id === fish.id)) {
                clearParked();
            }
        });
    }
    return (
        <>
            <div className="water-tools">
                <ReleaseControls
                    world={world}
                    history={history}
                    change={(positions) => routes.move(destination, positions)}
                    chooseArea={typeof destination === 'string' ? undefined : () => chooseArea(destination)}
                />
                <DiveTools trial={trial} drawingLoop={drawingLoop} setDrawingLoop={setDrawingLoop} routes={routes} />
                <span>Preview · {world.name} · {fish.swim.mode}</span>
                <small>All three save a copy. Your original stays in {view.world.name}.</small>
                {!!fish.disabledRules?.length && <small role="status">Reconnect missing rule targets in Build.</small>}
            </div>
            <div className="release-actions swim-keep">
                <ReleaseAction effect="Steer" disabled={disabled} onClick={() => release('Become')}>
                    {size ? 'Keep here · ' + size : 'Keep here'}
                </ReleaseAction>
                <ReleaseAction effect="Watch" disabled={disabled} onClick={() => release(true)}>
                    {size ? 'Release at ' + size : 'Release fish'}
                </ReleaseAction>
                <ReleaseAction effect="Edit" disabled={disabled} onClick={() => release(false)}>
                    {size ? 'Place at ' + size : 'Place in world'}
                </ReleaseAction>
            </div>
        </>
    );
}

interface ReleaseActionProps {
    readonly effect: 'Steer' | 'Watch' | 'Edit';
    readonly disabled: boolean;
    readonly onClick: () => void;
    readonly children: string;
}

function ReleaseAction({ effect, children, disabled, onClick }: ReleaseActionProps) {
    return (
        <button
            className={effect === 'Steer' ? 'primary' : undefined}
            disabled={disabled}
            aria-description={effect}
            onClick={onClick}
        >
            {children}
            <small aria-hidden="true">{effect}</small>
        </button>
    );
}

function DiveTools(
    { trial, drawingLoop, setDrawingLoop, routes }:
        & Pick<SwimReleaseProps, 'drawingLoop' | 'setDrawingLoop' | 'routes'>
        & { readonly trial: NonNullable<SwimReleaseProps['trial']>; }
) {
    const { fish, history } = trial;
    const path = (
        <SwimPath
            editing={drawingLoop}
            setEditing={setDrawingLoop}
            fish={fish}
            route={routes.route}
            change={(points) => routes.change(points, history)}
            undo={routes.undo}
        />
    );
    return drawingLoop ? path : (
        <div className="dive-actions">
            {!routes.route.length && (
                <button
                    onClick={() => {
                        routes.change([{ x: fish.x, z: fish.z, depth: .32 }], history);
                        setDrawingLoop(true);
                    }}
                >
                    Try a dive
                </button>
            )}
            {path}
        </div>
    );
}
