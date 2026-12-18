import { ArrowRight, Save } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { WorkshopFeedback } from '../controls/actions/studio-notice.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import { PhysicsSliders } from '../world/build/physical-properties.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { LaunchHeader, useLaunchReturn } from '../world/launch/launch-header.tsx';
import { LaunchStudio } from '../world/launch/launch-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { MotionPreview } from './motion-preview.tsx';
import { PaintedJoints } from './painted-joints.tsx';
import type { PaintedMotion } from './painted-motion.ts';
import { TravelAppearance } from './travel-appearance.tsx';
import {
    canTransform,
    proposeGait,
    proposeTravel,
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
            setModel(withGait(next, gait.kind, gait.tint));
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

export function TravelWorkshop(props: TravelWorkshopProps) {
    const { studio, name, back, cancel } = props;
    const { view, original, model, change, keep, error, stale, busy, locked } = useTravelDraft(props);
    const [launching, launch] = useState(false);
    const [marking, mark] = useState(false);
    const [painting, recordPainting] = useState<PaintedMotion>();
    const kit = painting?.item;
    const { button, remember } = useLaunchReturn(launching, 'dialog');
    function chooseWorld() {
        remember();
        launch(true);
    }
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
                    back={() => launch(false)}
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
                : (
                    <div className="recipe-editor">
                        <MotionPreview
                            studio={studio}
                            item={model}
                            choice={name === 'Fly' ? 'Fly' : 'Drive'}
                            label={name + ' preview'}
                        />
                        <div className="recipe-fields">
                            {kit
                                ? (
                                    <>
                                        <small>Your painted parts loop as editable animations.</small>
                                        <button onClick={() => mark(true)}>Move joints</button>
                                        <button
                                            onClick={() => {
                                                change(kit);
                                                recordPainting(undefined);
                                            }}
                                        >
                                            Use kit instead
                                        </button>
                                    </>
                                )
                                : (
                                    <>
                                        <button onClick={() => mark(true)}>
                                            Use painted{' '}
                                            {name === 'Fly' ? 'wings' : name === 'Drive' ? 'wheels' : 'legs'}
                                        </button>
                                        <TravelTools {...{ original, name, model, change }} physics={!!back} />
                                    </>
                                )}
                            {name === 'Drive' && <CartTools {...{ studio, model, change, locked, cancel }} />}
                            {(stale || error) && (
                                <small role="alert">{stale ? 'Drawing changed. Reopen the preview.' : error}</small>
                            )}
                            <TravelActions
                                {...{ name, busy, locked, keep }}
                                worldButton={button}
                                chooseWorld={back ? chooseWorld : undefined}
                            />
                        </div>
                    </div>
                )}
        </>
    );
}

interface CartToolsProps {
    readonly cancel: () => void;
    readonly studio: Studio;
    readonly model: WorldObject;
    readonly change: (item: WorldObject) => void;
    readonly locked: boolean;
}

function CartTools({ studio, model, change, locked, cancel }: CartToolsProps) {
    const wheels = model.travelDesign?.wheels;
    if (!wheels) {
        return null;
    }
    const { springs, ...bare } = wheels;
    function testCart() {
        studio.tryObject(model, 'Cart');
        if (studio.snapshot().testing) {
            cancel();
        }
    }
    function attach(springs?: 'Firm' | 'Soft') {
        const part = springs ? { ...bare, springs } : bare;
        change(withTravelPart(model, 'wheels', part));
    }
    if (!springs) {
        return <button onClick={() => attach('Firm')}>Attach trailer</button>;
    }
    return (
        <>
            <div className="row">
                {(['Firm', 'Soft'] as const).map((setting) => (
                    <button
                        key={setting}
                        aria-pressed={springs === setting}
                        onClick={() => attach(setting)}
                    >
                        {setting} springs
                    </button>
                ))}
            </div>
            <div className="row">
                <button onClick={() => attach()}>Detach trailer</button>
                <button disabled={locked} onClick={testCart}>Test cart</button>
            </div>
        </>
    );
}

interface TravelActionsProps {
    readonly name: TravelControl | Gait;
    readonly busy: boolean;
    readonly locked: boolean;
    readonly keep: () => void;
    readonly worldButton: React.RefObject<HTMLButtonElement | null>;
    readonly chooseWorld: (() => void) | undefined;
}

function TravelActions({ name, busy, locked, keep, chooseWorld, worldButton }: TravelActionsProps) {
    const save = (
        <button className={chooseWorld ? undefined : 'primary'} disabled={locked} aria-busy={busy} onClick={keep}>
            <Save aria-hidden="true" />
            {chooseWorld ? 'Keep for later' : 'Keep ' + name}
        </button>
    );
    if (!chooseWorld) {
        return save;
    }
    return (
        <>
            <small>Keep changes on this drawing, or choose a world to preview a copy.</small>
            <div className="release-actions">
                {save}
                <button className="primary" disabled={locked} aria-busy={busy} ref={worldButton} onClick={chooseWorld}>
                    Choose world<ArrowRight aria-hidden="true" />
                </button>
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
            <TravelAppearance name={name} item={model} change={change} />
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
