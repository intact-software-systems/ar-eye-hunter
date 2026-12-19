import { Waves } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { setAbility } from '../abilities/ability.ts';
import type { Gait, TravelControl } from '../abilities/travel-design.ts';
import { TravelWorkshop } from '../abilities/travel-workshop.tsx';
import { WorkshopFeedback } from '../controls/actions/studio-notice.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { FaceWorkshop } from '../drawing/face-workshop.tsx';
import { designSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import { companionModel } from '../play/travelling-companion.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { LaunchStudio } from '../world/launch/launch-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { toSwimEditWorld } from './edit-swimming.tsx';
import { FinButton } from './fin-editor.tsx';
import {
    motionPreview,
    useMotionFocus,
    type QuickMotion
} from './motion-picker.tsx';
import { parkedSwim, resumeSwim, type ParkedSwim, type SwimReturn } from './parked-swim.ts';
import {
    prepareIsland,
    swimTrial,
    type SwimRecipe
} from './prepare-island.ts';
import { LoopEditor } from './swim-path.tsx';
import { useWorkshopNavigation } from './use-workshop-navigation.ts';
import {
    Awakening,
    WorkshopChoices,
    WorkshopControls,
    WorkshopPreview
} from './workshop-choices.tsx';

import './swim-workshop.css';

export interface WorkshopProps {
    readonly audio: SoundBank;
    readonly studio: Studio;
    readonly item: WorldObject;
}

interface SessionProps extends WorkshopProps {
    readonly clearParked: () => void;
    readonly park: (saved: ParkedSwim) => void;
    readonly shape: () => void;
    readonly resume: SwimReturn | undefined;
    readonly designAtReturn: SwimmerDesign | undefined;
    readonly dialog: React.RefObject<HTMLDialogElement | null>;
    readonly close: () => void;
    readonly recipe: SwimRecipe;
    readonly change: (recipe: SwimRecipe) => void;
}

const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;

const firstSwim: SwimRecipe = {
    kind: 'Swim',
    speed: 2,
    personality: 'Curious',
    nearby: false,
    radius: 6
};

export function SwimWorkshop(props: WorkshopProps) {
    const draftKey = JSON.stringify([props.studio.snapshot().world.id, props.item.id]);
    return <DraftWorkshop {...props} key={draftKey} draftKey={draftKey} />;
}
interface DraftProps extends WorkshopProps {
    readonly draftKey: string;
}
function useWaterSpot({ draftKey, studio }: DraftProps) {
    const [loading, setLoading] = useState(true);
    const editing = !!studio.snapshot().editing;
    const [parked, park] = useState<ParkedSwim>();
    useEffect(() => {
        if (editing || studio.room) {
            return;
        }
        let active = true;
        void parkedSwim(draftKey, { read: studio.snapshot() }).then((saved) => {
            if (!active || !saved) {
                return;
            }
            park(saved);
        }).catch(() => {
            if (active) {
                studio.message('Could not restore the swim spot. Choose water again.');
            }
        }).finally(() => {
            if (active) {
                setLoading(false);
            }
        });
        return () => {
            active = false;
        };
    }, [draftKey, editing, studio]);
    async function clearParked() {
        if (!parked) {
            return;
        }
        try {
            await parkedSwim(draftKey, null);
            park(undefined);
        }
        catch {
            studio.message('Could not clear the saved swim spot. It may return after reload.');
        }
    }

    const save = useCallback((saved: ParkedSwim) => {
        park(saved);
        void parkedSwim(draftKey, saved).catch(() => {
            studio.message('Swim spot stays here only. Check device storage before leaving.');
        });
    }, [studio, draftKey]);
    return { loading, parked, clearParked, save };
}
function useWorkshopDialog(props: DraftProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { studio } = props;
    const { loading, parked, clearParked, save } = useWaterSpot(props);
    const [visit, start] = useState<Pick<SessionProps, 'resume' | 'designAtReturn'>>();
    const paper = useRef(false);
    const editing = !!studio.snapshot().editing;
    const [recipe, change] = useState<SwimRecipe>(firstSwim);
    async function closeWorkshop() {
        if (parked) {
            await clearParked();
        }
        dialog.current?.close();
    }
    function show() {
        const resume = parked && resumeSwim(studio.snapshot(), props.item, parked);
        if (parked) {
            if (!resume) {
                studio.message('The saved lake changed. Choose water again.');
            }
            change(parked.recipe);
        }
        if (!editing) {
            props.audio.cue('Release');
        }
        start({ resume, designAtReturn: parked?.design ?? undefined });
        dialog.current?.showModal();
    }
    useEffect(() => {
        if (!loading && studio.animateFromPaper === props.item.id && dialog.current) {
            studio.animateFromPaper = undefined;
            paper.current = true;
            show();
        }
    }, [loading, studio, props.item.id]);

    function shape() {
        paper.current = false;
        dialog.current?.close();
    }
    function reset() {
        if (dialog.current?.open) {
            return;
        }
        if (paper.current && studio.snapshot().mode === 'Create') {
            studio.mode('Draw');
        }
        paper.current = false;
        start(undefined);
    }
    const session = visit && { ...visit, dialog, recipe, change, clearParked, close: closeWorkshop, shape, park: save };
    return { session, dialog, show, editing, loading, parked, reset, closeWorkshop };
}
function cancel(event: React.SyntheticEvent<HTMLDialogElement>, studio: Studio, close: () => void) {
    const previous = event.currentTarget.querySelector<HTMLButtonElement>(
        '[data-creation-back="step"]'
    );
    if (studio.savingPlacement) {
        event.preventDefault();
    }
    else if (previous) {
        event.preventDefault();
        previous.click();
    }
    else {
        event.preventDefault();
        close();
    }
}

function DraftWorkshop(props: DraftProps) {
    const { session, dialog, show, editing, loading, parked, reset, closeWorkshop } = useWorkshopDialog(props);
    return (
        <>
            {editing
                ? <FinButton item={props.item} open={show} disabled={false} />
                : (
                    <button
                        className="primary"
                        disabled={loading}
                        aria-busy={loading}
                        aria-label={parked ? 'Place in water' : 'Bring to life'}
                        onClick={(event) => {
                            event.currentTarget.focus();
                            show();
                        }}
                    >
                        <Waves />
                        <span>
                            {parked ? 'Place in water' : 'Bring to life'}
                            <small className="change-move">{parked ? 'Resume' : 'Animate'}</small>
                        </span>
                    </button>
                )}
            <dialog
                aria-label={editing ? 'Swim direction and fin' : 'Bring to life'}
                className="swim-workshop"
                ref={dialog}
                onCancel={(event) => cancel(event, props.studio, closeWorkshop)}
                onClose={reset}
            >
                {session && <WorkshopSession {...props} {...session} />}
            </dialog>
        </>
    );
}

// The source keeps its dry controls. The copy can start a different movement.
function withoutTravelControls(item: WorldObject) {
    let copy = item;
    for (const name of item.abilities?.enabled ?? []) {
        if (name === 'Fly' || name === 'Drive' || name === 'Float') {
            copy = setAbility(copy, name, false);
        }
    }
    return copy;
}

function useWorkshop(props: SessionProps) {
    const { studio, item: source } = props;
    const [choice, chooseMotion] = useState<QuickMotion>();
    const [face, showFace] = useState(false);
    const [travel, chooseTravel] = useState<TravelControl | Gait>();
    const [rate, changeRate] = useState(1);
    const quick = useMemo(() => choice ? motionPreview(source, choice) : undefined, [source, choice]);
    const [design, setDesign] = useState<SwimmerDesign | undefined>(props.designAtReturn);
    const { draft, draftSource, editing, world } = studio.snapshot();
    const drawing = draft === source ? draftSource : undefined;
    const navigation = useWorkshopNavigation(source, !!editing, props);
    const { target, route, history, finEdit } = navigation;
    const model = useMemo(() => {
        const drawingModel = designSwimmer(source, design, drawing);
        return editing ? drawingModel : withoutTravelControls(drawingModel);
    }, [source, design, drawing, editing]);
    const item = useMemo(() => finEdit ? { ...model, swimDesign: finEdit.design } : model, [model, finEdit]);
    const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    const selected = history.at(-1)?.fit;
    const editedWorld = useMemo(() => editing && item.swim ? toSwimEditWorld(world, item) : undefined, [
        editing,
        world,
        item
    ]);
    const prepared = useMemo(
        () => choice || editedWorld ? undefined : prepareIsland({ studio, item, selected }, target),
        [editedWorld, choice, studio, item, selected, target]
    );
    const trial = useMemo(() => prepared && swimTrial({ prepared, recipe: props.recipe, route, history }), [
        prepared,
        props.recipe,
        route,
        history
    ]);
    const issue = prepared?.error ?? trial?.issue;
    return {
        ...navigation,
        face,
        showFace,
        travel,
        chooseTravel,
        ...props,
        source,
        choice,
        chooseMotion,
        rate,
        changeRate,
        quick,
        design,
        setDesign,
        item,
        paused,
        setPaused,
        trial,
        previewWorld: issue ? undefined : quick?.world ?? editedWorld ?? trial?.world,
        issue
    };
}

export type Workshop = ReturnType<typeof useWorkshop>;

function useGreeting(workshop: Workshop) {
    const [greeting, greet] = useState(true);
    const finish = useCallback(() => greet(false), []);
    const welcome = !workshop.step && !workshop.choice && !workshop.finEdit && !workshop.face &&
        !workshop.travel && !workshop.launching && !workshop.recipes;
    useEffect(() => {
        if (!welcome) {
            finish();
        }
    }, [welcome, finish]);
    const replay = () => {
        workshop.audio.cue('Release');
        greet(true);
    };
    return { greeting, welcome, finish, replay };
}

function useAutomaticReturn({ trial, step, destination, recipe, design, route, park }: Workshop) {
    useEffect(() => {
        if (step !== 3 || !trial) {
            return;
        }
        const { id, x, z, turns } = trial.fish;
        park({
            candidate: id,
            target: typeof destination === 'string' ? { landscape: destination } : { world: destination.id },
            recipe,
            design: design ?? null,
            route,
            x,
            z,
            turns
        });
    }, [trial, step, destination, recipe, design, route, park]);
}

function WorkshopSession(props: SessionProps) {
    const workshop = useWorkshop(props);
    useAutomaticReturn(workshop);
    const { greeting, welcome, finish, replay } = useGreeting(workshop);
    const { studio, source, close, launching, launch, recipes, area } = workshop;
    useMotionFocus(props.dialog, launching ?? workshop.travel);
    if (workshop.face) {
        return <FaceWorkshop studio={studio} source={source} close={close} back={() => workshop.showFace(false)} />;
    }
    if (workshop.travel) {
        return (
            <TravelWorkshop
                studio={studio}
                source={source}
                name={workshop.travel}
                back={() => workshop.chooseTravel(undefined)}
                cancel={close}
            />
        );
    }
    if (launching) {
        return (
            <WorkshopFeedback studio={studio} localAlert={false}>
                <LaunchStudio
                    studio={studio}
                    source={source}
                    travel={launching === 'Companion'
                        ? { kind: 'Companion', model: companionModel(source) }
                        : launching !== 'Choose'
                        ? { kind: launching, model: withoutTravelControls(source) }
                        : undefined}
                    back={() => launch(undefined)}
                    cancel={close}
                />
            </WorkshopFeedback>
        );
    }
    return (
        <WorkshopFeedback studio={studio} localAlert={!!workshop.finEdit}>
            <WorkshopHeader {...workshop} />
            {area || recipes ? <WorkshopChoices {...workshop} /> : (
                <LoopEditor>
                    {welcome && greeting
                        ? <Awakening studio={studio} item={source} finish={finish} />
                        : <WorkshopPreview {...workshop} replay={welcome ? replay : undefined} />}

                    <WorkshopControls {...workshop} finish={finish} />
                </LoopEditor>
            )}
        </WorkshopFeedback>
    );
}

function WorkshopHeader(workshop: Workshop) {
    const { step, recipes, area, launch, close, back, shape } = workshop;
    const title = workshop.finEdit ? 'Swim & fin' : area ? 'Choose area' : recipes ? 'Motion recipes' : steps[step];
    return (
        <div className="row">
            <button data-creation-back={step && !workshop.finEdit ? 'step' : 'workshop'} onClick={back}>
                Back
            </button>
            {step === 0 && !recipes && !area && !workshop.finEdit
                ? (
                    <button className="friend-start" data-motion="Companion" onClick={() => launch('Companion')}>
                        Make a friend
                    </button>
                )
                : step === 3 && !area
                ? (
                    <button onClick={workshop.trial ? shape : back}>
                        Back to Shape
                    </button>
                )
                : <strong>{title}</strong>}
            <button onClick={close}>Cancel</button>
        </div>
    );
}
