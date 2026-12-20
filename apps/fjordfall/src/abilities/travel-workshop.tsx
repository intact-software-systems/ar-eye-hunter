import { ArrowRight, Save } from 'lucide-react';
import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { WorkshopFeedback } from '../controls/actions/studio-notice.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import { PhysicsSliders } from '../world/build/physical-properties.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { LaunchHeader, useLaunchReturn } from '../world/launch/launch-header.tsx';
import { LaunchStudio } from '../world/launch/launch-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { MotionPreview } from './motion-preview.tsx';
import { Nose, PaintedJoints } from './painted-joints.tsx';
import { paintMotion, wheelCentres, type PaintedMotion } from './painted-motion.ts';
import { TravelAppearance } from './travel-appearance.tsx';
import {
    canTransform,
    faceVehicle,
    proposeGait,
    proposeTravel,
    rideFeels,
    travelPairs,
    wingsAndWheels,
    withGait,
    withTravelPart,
    type Gait,
    type TravelControl
} from './travel-design.ts';
import { travelParts } from './travel-parts.ts';

export function TravelParts({ studio, item }: RuleFocus) {
    const [name, open] = useState<TravelControl>();
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if (name) {
            ref.current?.showModal();
        }
    }, [name]);
    const close = () => open(undefined);
    return (
        <>
            <button onClick={() => open('Fly')}>Wings</button>
            <button onClick={() => open('Drive')}>Wheels</button>
            {name && (
                <dialog
                    ref={ref}
                    className="swim-workshop travel-parts"
                    aria-label={name === 'Fly' ? 'Wings' : 'Wheels'}
                    onCancel={close}
                >
                    <TravelWorkshop studio={studio} source={item} name={name} cancel={close} />
                </dialog>
            )}
        </>
    );
}

interface TravelWorkshopProps {
    readonly studio: Studio;
    readonly source: WorldObject;
    readonly name: TravelControl | Gait;
    readonly back?: () => void;
    readonly cancel: () => void;
}

function useTravelDraft({ studio, source, name, back, cancel }: TravelWorkshopProps) {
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

function usePaintedKit({ studio, name }: TravelWorkshopProps, { model, original }: ReturnType<typeof useTravelDraft>) {
    const [painting, recordPainting] = useState<PaintedMotion>();
    const kit = painting?.item;
    const [extra, showExtra] = useState(false);
    const [suggestion] = useState(() => {
        if (name !== 'Drive') {
            return;
        }
        const joints = wheelCentres(original);
        if (joints) {
            return { ids: [studio.nextId(), studio.nextId()], joints };
        }
    });
    const fitted = kit ?? model;
    const comparison = useMemo(() => {
        if (name !== 'Drive' || typeof fitted === 'string' || !fitted.travelDesign?.wheels) {
            return;
        }
        const proposal = painting ?? (suggestion && { ...suggestion, item: fitted, name, forward: fitted.forward });
        if (!proposal) {
            return;
        }
        const painted = paintMotion(proposal);
        if (typeof painted !== 'string') {
            return { proposal, painted };
        }
    }, [name, fitted, painting, suggestion]);
    return { painting, recordPainting, kit, extra, showExtra, comparison };
}

function reviseRide(item: WorldObject, changes: Pick<WorldObject, 'pilotFit'> | Pick<WorldObject, 'rideFeel'>) {
    const updated = { ...item, ...changes };
    if ('rideFeel' in changes && !changes.rideFeel) {
        const { rideFeel, ...steady } = updated;
        return steady;
    }
    return updated;
}
function useTravelEditor(props: TravelWorkshopProps) {
    const { studio, cancel } = props;
    const draft = useTravelDraft(props);
    const { model, change } = draft;
    const kitState = usePaintedKit(props, draft);
    const { painting, recordPainting } = kitState;
    const [launching, launch] = useState<'here' | 'choose'>();
    const [marking, mark] = useState(false);
    function changeKit(next: WorldObject) {
        change(next);
        if (painting) {
            recordPainting({ ...painting, item: next, forward: next.forward });
        }
    }
    function revise(changes: Pick<WorldObject, 'pilotFit'> | Pick<WorldObject, 'rideFeel'>) {
        if (typeof model === 'string') {
            return;
        }

        change(reviseRide(model, changes));
        if (painting) {
            recordPainting({ ...painting, item: reviseRide(painting.item, changes) });
        }
    }
    function face(forward: number) {
        if (typeof model === 'string') {
            return;
        }
        change(faceVehicle(model, forward));
        if (painting) {
            recordPainting({ ...painting, item: faceVehicle(painting.item, forward), forward });
        }
    }
    const { button, remember } = useLaunchReturn(!!launching, 'dialog');
    function testCart() {
        if (typeof model !== 'string') {
            studio.tryObject(model, 'Cart');
            if (studio.snapshot().testing) {
                cancel();
            }
        }
    }
    function chooseWorld() {
        remember();
        launch('choose');
    }
    return {
        ...draft,
        ...kitState,
        changeKit,
        revise,
        face,
        launching,
        launch,
        marking,
        mark,
        button,
        testCart,
        previewHere: draft.view.world.game ? undefined : () => {
            remember();
            launch('here');
        },
        chooseWorld
    };
}
interface PreviewProps {
    readonly editor: ReturnType<typeof useTravelEditor>;
    readonly model: WorldObject;
    readonly name: TravelWorkshopProps['name'];
    readonly physics: boolean;
}

export function TravelWorkshop(props: TravelWorkshopProps) {
    const { studio, name, back, cancel } = props;
    const editor = useTravelEditor(props);
    const { view, original, launch, launching, model } = editor;
    const { kit, mark, marking, painting } = editor;
    const { recordPainting, showExtra, change } = editor;
    if (marking && typeof model !== 'string') {
        return (
            <PaintedJoints
                item={kit ?? model}
                prior={painting}
                name={name}
                nextId={studio.nextId}
                back={() => mark(false)}
                preview={(next, applied) => {
                    recordPainting(applied);
                    showExtra(false);
                    change(next);
                    mark(false);
                }}
            />
        );
    }
    if (launching && typeof model !== 'string') {
        return (
            <WorkshopFeedback studio={studio} localAlert={false}>
                <LaunchStudio
                    studio={studio}
                    source={original}
                    travel={{ model, kind: name === 'Fly' ? 'Bird' : 'Vehicle' }}
                    here={launching === 'here'}
                    back={() => launch(undefined)}
                    cancel={cancel}
                />
            </WorkshopFeedback>
        );
    }
    return (
        <>
            {back
                ? <LaunchHeader title={name + ' preview'} busy={view.busy} back={back} cancel={cancel} />
                : (
                    <div className="row">
                        <strong>{name === 'Fly' ? 'Wings · Fly' : 'Wheels · Drive'}</strong>
                        <button onClick={cancel}>Cancel</button>
                    </div>
                )}
            {typeof model === 'string'
                ? <p role="alert">{model}</p>
                : <RidePreview editor={editor} model={model} name={name} physics={!!back} studio={studio} />}
        </>
    );
}
function RidePreview(props: PreviewProps & { readonly studio: Studio; }) {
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

interface TravelActionsProps {
    readonly testCart: (() => void) | undefined;
    readonly name: TravelControl | Gait;
    readonly busy: boolean;
    readonly locked: boolean;
    readonly keep: () => void;
    readonly worldButton: React.RefObject<HTMLButtonElement | null>;
    readonly previewHere: (() => void) | undefined;
    readonly chooseWorld: (() => void) | undefined;
}

function TravelActions(
    { name, busy, locked, keep, chooseWorld, previewHere, worldButton, testCart }: TravelActionsProps
) {
    const save = (
        <button className={chooseWorld ? undefined : 'primary'} disabled={locked} aria-busy={busy} onClick={keep}>
            <Save aria-hidden="true" />
            {chooseWorld ? 'Keep for later' : 'Keep ' + name}
        </button>
    );
    const trial = testCart && <button disabled={locked} onClick={testCart}>Test cart</button>;
    if (!chooseWorld) {
        return trial ? <div className="release-actions">{trial}{save}</div> : save;
    }
    return (
        <>
            {trial}
            <small>Keep for later saves the design. Preview to place it.</small>
            <div className="release-actions" data-current-world={!!previewHere}>
                {previewHere && (
                    <button className="primary" disabled={locked} onClick={previewHere}>Preview here</button>
                )}
                <button
                    className={previewHere ? undefined : 'primary'}
                    disabled={locked}
                    aria-busy={busy}
                    ref={worldButton}
                    onClick={chooseWorld}
                >
                    Choose world<ArrowRight aria-hidden="true" />
                </button>
                {save}
            </div>
        </>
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
