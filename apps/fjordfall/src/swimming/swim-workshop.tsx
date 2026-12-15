import { Waves } from 'lucide-react';
import {
    useMemo,
    useRef,
    useState
} from 'react';

import { RecipeEditor } from '../abilities/recipe-editor.tsx';
import type { Gait, TravelControl } from '../abilities/travel-design.ts';
import { TravelWorkshop } from '../abilities/travel-workshop.tsx';
import { FaceWorkshop } from '../drawing/face-workshop.tsx';
import { designSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import { companionModel } from '../play/travelling-companion.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { LaunchStudio } from '../world/launch-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { toSwimEditWorld } from './edit-swimming.tsx';
import {
    FinButton,
    FinEditor,
    startFinEdit
} from './fin-editor.tsx';
import {
    MotionPicker,
    motionPreview,
    type QuickMotion
} from './motion-picker.tsx';
import { PersonalityPicker } from './personality-picker.tsx';
import {
    prepareIsland,
    releaseDestinations,
    resolveSwimFit,
    swimTrial,
    type SwimRecipe
} from './prepare-island.ts';
import { SwimArea } from './release-position.tsx';
import { RestControls } from './rest-controls.tsx';
import { SwimPreview } from './swim-preview.tsx';
import { SwimRelease } from './swim-release.tsx';
import { SwimmerParts } from './swimmer-parts.tsx';
import { useWorkshopNavigation } from './use-workshop-navigation.ts';
import './swim-workshop.css';

interface WorkshopProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

interface SessionProps extends WorkshopProps {
    readonly close: () => void;
    readonly recipe: SwimRecipe;
    readonly change: (recipe: SwimRecipe) => void;
}

const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;

export function SwimWorkshop(props: WorkshopProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const editing = !!props.studio.snapshot().editing;
    const [open, setOpen] = useState(false);
    const [recipe, change] = useState<SwimRecipe>({
        kind: 'Swim',
        speed: 2,
        personality: 'Curious',
        nearby: false,
        radius: 6
    });
    function show() {
        setOpen(true);
        dialog.current!.showModal();
    }
    return (
        <>
            {editing
                ? <FinButton item={props.item} open={show} disabled={false} />
                : (
                    <button className="primary" onClick={show}>
                        <Waves />Bring to life
                    </button>
                )}
            <dialog
                aria-label={editing ? 'Swim direction and fin' : 'Bring to life'}
                className="swim-workshop"
                ref={dialog}
                inert={props.studio.savingPlacement}
                onCancel={(event) => {
                    if (props.studio.savingPlacement) {
                        event.preventDefault();
                    }
                }}
                onClose={() => setOpen(false)}
            >
                {open && (
                    <WorkshopSession
                        {...props}
                        recipe={recipe}
                        change={change}
                        close={() => dialog.current?.close()}
                    />
                )}
            </dialog>
        </>
    );
}

function useWorkshop({ studio, item: source, recipe, close, change }: SessionProps) {
    const [choice, chooseMotion] = useState<QuickMotion>();
    const [face, showFace] = useState(false);
    const [travel, chooseTravel] = useState<TravelControl | Gait>();
    const [rate, changeRate] = useState(1);
    const quick = useMemo(() => choice ? motionPreview(source, choice) : undefined, [source, choice]);
    const [design, setDesign] = useState<SwimmerDesign>();
    const { draft, draftSource, editing, world } = studio.snapshot();
    const drawing = draft === source ? draftSource : undefined;
    const navigation = useWorkshopNavigation(source, !!editing, close);
    const { target, route, history, finEdit } = navigation;
    const model = useMemo(() => designSwimmer(source, design, drawing), [source, design, drawing]);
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
    const trial = useMemo(() => prepared && swimTrial({ prepared, recipe, route, history }), [
        prepared,
        recipe,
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
        studio,
        source,
        recipe,
        change,
        close,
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

type Workshop = ReturnType<typeof useWorkshop>;

function WorkshopSession(props: SessionProps) {
    const workshop = useWorkshop(props);
    const { studio, source, close, launching, launch, back, recipes, step, area } = workshop;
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
            <LaunchStudio
                studio={studio}
                source={source}
                travel={launching === 'Companion' ? { kind: 'Companion', model: companionModel(source) } : undefined}
                back={() => launch(undefined)}
                cancel={close}
            />
        );
    }
    const title = workshop.finEdit ? 'Swim & fin' : area ? 'Choose area' : recipes ? 'Motion recipes' : steps[step];
    return (
        <>
            <div className="row">
                <button onClick={back}>Back</button>
                <strong>{title}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {area || recipes ? <WorkshopChoices {...workshop} /> : (
                <>
                    <WorkshopPreview {...workshop} />
                    <WorkshopControls {...workshop} />
                </>
            )}
        </>
    );
}

function WorkshopChoices(
    { area, item, step, trial, routes, choose, studio, source, close, change, showRecipes, chooseMotion, setStep }:
        Workshop
) {
    if (area) {
        return (
            <SwimArea
                world={area}
                item={item}
                history={step === 3 && trial ? trial.history : routes.placements(area)}
                place={(positions) => {
                    routes.move(area, positions);
                    choose(area);
                }}
            />
        );
    }
    return (
        <RecipeEditor
            studio={studio}
            item={source}
            close={close}
            swim={(recipe) => {
                change(recipe);
                showRecipes(false);
                chooseMotion(undefined);
                setStep(1);
            }}
        />
    );
}

function WorkshopControls(workshop: Workshop) {
    const { finEdit, editFin, studio, back, step } = workshop;
    if (finEdit) {
        return <FinEditor studio={studio} edit={finEdit} change={editFin} done={back} />;
    }
    switch (step) {
        case 0:
            return (
                <MotionPicker
                    face={() => workshop.showFace(true)}
                    travel={workshop.chooseTravel}
                    launch={() => workshop.launch('Choose')}
                    companion={() => workshop.launch('Companion')}
                    recipes={() => workshop.showRecipes(true)}
                    item={workshop.source}
                    previewing={!!workshop.previewWorld}
                    paused={workshop.paused}
                    toggle={() => workshop.setPaused(!workshop.paused)}
                    choice={workshop.choice}
                    choose={workshop.chooseMotion}
                    speed={workshop.rate}
                    changeSpeed={workshop.changeRate}
                    swim={() => {
                        workshop.chooseMotion(undefined);
                        workshop.setStep(1);
                    }}
                    studio={workshop.studio}
                    quick={workshop.quick}
                    close={workshop.close}
                />
            );
        case 1:
            return <SwimSettings {...workshop} />;
        case 2:
            return <SwimDestinations {...workshop} />;
        case 3:
            return <SwimRelease {...workshop} />;
    }
}

function SwimDestinations({ studio, item, choose, chooseArea }: Workshop) {
    const view = studio.snapshot();
    const destinations = useMemo(
        () => releaseDestinations(view.worlds, view.world, !view.editing && !studio.room),
        [view.worlds, view.world, view.editing, studio.room]
    );
    const checkWater = useMemo(() => (world: FjordWorld) => !!resolveSwimFit(world, item), [item]);
    return (
        <WorldChoices
            worlds={destinations}
            current={view.world.id}
            locked={view.busy || !!studio.room}
            open={choose}
            create={choose}
            checkWater={checkWater}
            chooseArea={chooseArea}
        />
    );
}

function WorkshopPreview(
    { quick, trial, previewWorld, issue, rate, paused, setPaused, studio, step, drawingLoop, routes, finEdit }: Workshop
) {
    const swimming = step !== 0 || !!finEdit;
    if (!previewWorld) {
        return swimming && issue ? <p role="alert">{issue}</p> : null;
    }
    return (
        <div className="swim-window">
            <SwimPreview
                world={previewWorld}
                clip={quick?.motion.clip}
                rate={rate}
                paused={paused}
                quality={studio.graphics.choice}
                placement={step === 3}
                editLoop={step === 3 && drawingLoop && trial
                    ? (points) => routes.change(points, trial.history)
                    : undefined}
            />
            {trial?.size && <span className="swim-size">Swimming copy · {trial.size}</span>}
            {swimming && (
                <button onClick={() => setPaused(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
            )}
        </div>
    );
}

function SwimSettings({ source, editFin, design, setDesign, recipe, change, setStep }: Workshop) {
    return (
        <div className="swim-settings">
            <SwimmerParts
                openFin={() => editFin(startFinEdit(source))}
                item={source}
                design={design}
                change={setDesign}
            />
            <PersonalityPicker
                value={recipe.personality}
                choose={(personality) => change({ ...recipe, personality })}
            />
            <RestControls schedule={recipe.schedule} change={(schedule) => change({ ...recipe, schedule })} />
            <label>
                Speed{' '}
                <input
                    type="range"
                    min={1}
                    max={8}
                    value={recipe.speed}
                    onChange={(event) => change({ ...recipe, speed: event.target.valueAsNumber })}
                />
                {recipe.speed} m/s
            </label>
            <div className="row">
                <button aria-pressed={!recipe.nearby} onClick={() => change({ ...recipe, nearby: false })}>
                    Free swim
                </button>
                <button aria-pressed={recipe.nearby} onClick={() => change({ ...recipe, nearby: true })}>
                    Stay nearby
                </button>
            </div>
            <button className="primary" onClick={() => setStep(2)}>Choose world</button>
        </div>
    );
}
