import { Thumbnail } from '../../rules/target-picker.tsx';
import { PhysicsSliders } from '../../world/build/physical-properties.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { MotionPreview } from '../motion-preview.tsx';
import { Nose } from './painted-joints.tsx';
import { TravelActions } from './travel-actions.tsx';
import { TravelAppearance } from './travel-appearance.tsx';
import {
    rideFeels,
    type Gait,
    type TravelControl
} from './travel-design.ts';
import type { TravelWorkshopProps } from './use-travel-draft.ts';
import { useTravelEditor } from './use-travel-editor.ts';
import { canTransform, wingsAndWheels } from './vehicle-form.ts';

interface PreviewProps {
    readonly editor: ReturnType<typeof useTravelEditor>;
    readonly model: WorldObject;
    readonly name: TravelWorkshopProps['name'];
    readonly physics: boolean;
}

export function RidePreview(props: PreviewProps & { readonly studio: Studio; }) {
    const { name, model, studio, editor, physics } = props;
    const { comparison, busy, locked, keep, button, chooseWorld, testCart, error, stale, revise } = editor;
    return (
        <div className="recipe-editor" data-compare={!!comparison || !physics}>
            <MotionPreview
                key={name}
                steerable
                studio={studio}
                item={model}
                choice={name === 'Fly' ? 'Fly' : 'Drive'}
                label={name + ' preview'}
            />
            <div className="recipe-fields">
                <div className="ride-options">
                    {physics && (
                        <label>
                            Ride feel
                            <select
                                value={model.rideFeel ?? 'Steady'}
                                onChange={(event) =>
                                    revise({ rideFeel: rideFeels.find((feel) => feel === event.target.value) })}
                            >
                                <option>Steady</option>
                                {rideFeels.map((feel) => <option key={feel}>{feel}</option>)}
                            </select>
                        </label>
                    )}
                    {name === 'Drive' && <WheelChoice {...props} />}
                    <JointChoice {...props} />
                    {physics && <Rider model={model} fit={(pilotFit) => revise({ pilotFit })} />}
                </div>
                {(stale || error) && (
                    <small role="alert">{stale ? 'Drawing changed. Reopen the preview.' : error}</small>
                )}
                <TravelActions
                    {...{ name, busy, locked, keep }}
                    testCart={name === 'Drive' && model.travelDesign?.wheels?.springs
                        ? testCart
                        : undefined}
                    worldButton={button}
                    chooseWorld={physics ? chooseWorld : undefined}
                    previewHere={editor.previewHere}
                    perchRoute={editor.perchRoute}
                />
            </div>
        </div>
    );
}

function WheelChoice({ model, editor }: PreviewProps) {
    const { original, face, comparison, kit, extra, showExtra, change, recordPainting } = editor;
    return (
        <>
            <div className="drive-heading">
                <Thumbnail item={original} fit />
                <Nose forward={model.forward} face={face} />
            </div>
            {comparison && (
                <div className="row" role="group" aria-label="Compare wheels">
                    <button
                        aria-pressed={!!kit && !extra}
                        onClick={() => {
                            recordPainting(comparison.proposal);
                            showExtra(false);
                            change(comparison.painted);
                        }}
                    >
                        Painted wheels
                    </button>
                    <button
                        aria-pressed={!kit || extra}
                        onClick={() => {
                            showExtra(true);
                            change(comparison.proposal.item);
                        }}
                    >
                        Extra wheels
                    </button>
                </div>
            )}
        </>
    );
}

function JointChoice({ name, model, editor, physics }: PreviewProps) {
    const { original, kit, extra, comparison, mark, change, recordPainting, changeKit } = editor;
    return (
        <>
            <button onClick={() => mark(true)}>
                {kit && !extra ? 'Move joints' : comparison
                    ? 'Mark wheel centres'
                    : 'Use painted ' +
                        (name === 'Fly' ? 'wings' : name === 'Drive' ? 'wheels' : 'legs')}
            </button>
            {kit && !extra
                ? (
                    <>
                        <small>Your painted parts loop as editable animations.</small>
                        {!comparison && (
                            <button
                                onClick={() => {
                                    change(kit);
                                    recordPainting(undefined);
                                }}
                            >
                                Use kit instead
                            </button>
                        )}
                    </>
                )
                : <TravelTools {...{ original, name, model }} change={changeKit} physics={physics} />}
        </>
    );
}

interface RiderProps {
    readonly model: WorldObject;
    readonly fit: (fit: NonNullable<WorldObject['pilotFit']>) => void;
}

function Rider({ model, fit }: RiderProps) {
    return (
        <details className="travel-physics">
            <summary>Rider</summary>
            <label>
                Seat
                <select
                    value={model.pilotFit?.side ?? 'Auto'}
                    onChange={(event) => {
                        const side = event.target.value;
                        if (
                            side === 'Auto' || side === 'Left' || side === 'Centre' ||
                            side === 'Right'
                        ) {
                            fit({ side, grip: model.pilotFit?.grip ?? 'Auto' });
                        }
                    }}
                >
                    <option>Auto</option>
                    <option>Left</option>
                    <option>Centre</option>
                    <option>Right</option>
                </select>
            </label>
            <label>
                Grip height
                <select
                    value={model.pilotFit?.grip ?? 'Auto'}
                    onChange={(event) => {
                        const grip = event.target.value;
                        if (grip === 'Auto' || grip === 'Low' || grip === 'High') {
                            fit({ side: model.pilotFit?.side ?? 'Auto', grip });
                        }
                    }}
                >
                    <option>Auto</option>
                    <option>Low</option>
                    <option>High</option>
                </select>
            </label>
        </details>
    );
}

interface TravelToolsProps {
    readonly original: WorldObject;
    readonly name: TravelControl | Gait;
    readonly model: WorldObject;
    readonly change: (item: WorldObject) => void;
    readonly physics: boolean;
}

function TravelTools({ original, name, model, change, physics }: TravelToolsProps) {
    return (
        <>
            <TravelAppearance name={name} item={model} change={change} trailer={name === 'Drive'} />
            {(name === 'Drive' || name === 'Fly') && (canTransform(model)
                ? <small role="status">Wings and wheels · Take flight or land while driving in solo play.</small>
                : <button onClick={() => change(wingsAndWheels(model))}>Wings and wheels</button>)}
            {original.travelDesign?.wheels && model.travelDesign?.gait && (
                <small>Legs replace wheels on this design.</small>
            )}
            {original.travelDesign?.gait && model.travelDesign?.wheels && (
                <small>Wheels replace legs on this design.</small>
            )}
            {physics && (
                <details className="travel-physics">
                    <summary>Physics</summary>
                    <PhysicsSliders item={model} change={change} />
                </details>
            )}
        </>
    );
}
