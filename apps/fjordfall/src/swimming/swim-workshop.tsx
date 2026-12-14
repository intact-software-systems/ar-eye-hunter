import { Waves } from 'lucide-react';
import {
    useMemo,
    useRef,
    useState
} from 'react';

import { RecipeEditor } from '../abilities/recipe-editor.tsx';
import { designSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import { saveAnimation } from '../parts/animation-track.ts';
import type { SwimPoint } from '../play/swim.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { LaunchStudio } from '../world/launch-studio.tsx';
import { releaseCreation, type Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import {
    MotionPicker,
    motionPreview,
    type QuickMotion
} from './motion-picker.tsx';
import { PersonalityPicker } from './personality-picker.tsx';
import {
    prepareIsland,
    releaseDestinations,
    releaseSites,
    swimTrial,
    type SwimRecipe
} from './prepare-island.ts';
import {
    ReleaseControls,
    SwimArea,
    type ReleasePosition
} from './release-position.tsx';
import { RestControls } from './rest-controls.tsx';
import { SwimPath } from './swim-path.tsx';
import { SwimPreview } from './swim-preview.tsx';
import { SwimmerParts } from './swimmer-parts.tsx';
import { useSwimRoutes } from './use-swim-routes.ts';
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

const emptyRoute: readonly SwimPoint[] = [];
const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;

export function SwimWorkshop(props: WorkshopProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    const [recipe, change] = useState<SwimRecipe>({
        kind: 'Swim',
        speed: 2,
        personality: 'Curious',
        nearby: false,
        radius: 6
    });
    return (
        <>
            <button
                className="primary"
                onClick={() => {
                    setOpen(true);
                    dialog.current!.showModal();
                }}
            >
                <Waves />Bring to life
            </button>
            <dialog
                aria-label="Bring to life"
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

function useWorkshopNavigation(close: () => void) {
    const [launching, launch] = useState(false);
    const [recipes, showRecipes] = useState(false);
    const [step, setStep] = useState(0);
    const [area, chooseArea] = useState<FjordWorld>();
    const [destination, setDestination] = useState<Destination>('Archipelago');
    const [drawingLoop, setDrawingLoop] = useState(false);
    const routes = useSwimRoutes(destination);
    function choose(name: Destination) {
        setDrawingLoop(routes.has(name));
        setDestination(name);
        chooseArea(undefined);
        setStep(3);
    }
    function back() {
        if (area) {
            chooseArea(undefined);
        }
        else if (recipes) {
            showRecipes(false);
        }
        else if (step) {
            setDestination('Archipelago');
            setStep(step - 1);
        }
        else {
            close();
        }
    }

    return {
        launching,
        launch,
        recipes,
        showRecipes,
        step,
        setStep,
        area,
        chooseArea,
        destination,
        drawingLoop,
        setDrawingLoop,
        routes,
        choose,
        back
    };
}

const emptyHistory: readonly ReleasePosition[] = [];

function useWorkshop({ studio, item: source, recipe, close, change }: SessionProps) {
    const [choice, chooseMotion] = useState<QuickMotion>();
    const [rate, changeRate] = useState(1);
    const quick = useMemo(() => choice ? motionPreview(source, choice) : undefined, [source, choice]);
    const [design, setDesign] = useState<SwimmerDesign>();
    const { draft, draftSource } = studio.snapshot();
    const drawing = draft === source ? draftSource : undefined;
    const item = useMemo(() => designSwimmer(source, design, drawing), [source, design, drawing]);
    const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    const navigation = useWorkshopNavigation(close);
    const { step, routes, destination } = navigation;
    const route = step === 3 ? routes.route : emptyRoute;
    const history = step === 3 ? routes.placements(destination) : emptyHistory;
    const sites = history.at(-1)?.sites;
    const prepared = useMemo(() => choice ? undefined : prepareIsland({ studio, item, sites }, destination), [
        choice,
        studio,
        item,
        sites,
        destination
    ]);
    const trial = useMemo(() => prepared && swimTrial({ prepared, recipe, route, history }), [
        prepared,
        recipe,
        route,
        history
    ]);
    const issue = prepared?.error ?? trial?.issue;
    return {
        ...navigation,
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
        route,
        trial,
        issue
    };
}

type Workshop = ReturnType<typeof useWorkshop>;

function WorkshopSession(props: SessionProps) {
    const workshop = useWorkshop(props);
    const { studio, source, close, launching, launch, back, recipes, step, area, issue } = workshop;
    if (launching) {
        return <LaunchStudio studio={studio} source={source} back={() => launch(false)} cancel={close} />;
    }
    const title = area ? 'Choose area' : steps[step];
    return (
        <>
            <div className="row">
                <button onClick={back}>Back</button>
                <strong>{recipes ? 'Motion recipes' : title}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {area
                ? (
                    <SwimArea
                        world={area}
                        item={workshop.item}
                        history={step === 3 && workshop.trial
                            ? workshop.trial.history
                            : workshop.routes.placements(area)}
                        place={(positions) => {
                            workshop.routes.move(area, positions);
                            workshop.choose(area);
                        }}
                    />
                )
                : recipes
                ? (
                    <RecipeEditor
                        studio={studio}
                        item={source}
                        close={close}
                        swim={(recipe) => {
                            workshop.change(recipe);
                            workshop.showRecipes(false);
                            workshop.chooseMotion(undefined);
                            workshop.setStep(1);
                        }}
                    />
                )
                : (
                    <>
                        {issue && <p role="alert">{issue}</p>}
                        <WorkshopPreview {...workshop} />
                        {step === 0 && <WorkshopMotion {...workshop} />}
                        {step === 1 && <SwimSettings {...workshop} />}
                        {step === 2 && <SwimDestinations {...workshop} />}
                        {step === 3 && <SwimRelease {...workshop} />}
                    </>
                )}
        </>
    );
}

function SwimDestinations({ studio, item, choose, chooseArea }: Workshop) {
    const view = studio.snapshot();
    const destinations = useMemo(
        () => releaseDestinations(view.worlds, view.world, !view.editing && !studio.room),
        [view.worlds, view.world, view.editing, studio.room]
    );
    const checkWater = useMemo(() => (world: FjordWorld) => releaseSites(world, item).length > 0, [item]);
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
    { quick, trial, issue, rate, paused, setPaused, studio, step, drawingLoop, routes }: Workshop
) {
    const world = quick?.world ?? trial?.world;
    if (!world || issue) {
        return;
    }
    return (
        <div className="swim-window">
            <SwimPreview
                world={world}
                clip={quick?.motion.clip}
                rate={rate}
                paused={paused}
                quality={studio.graphics.choice}
                placement={step === 3}
                editLoop={step === 3 && drawingLoop && trial
                    ? (points) => routes.change(points, trial.history)
                    : undefined}
            />
            {step !== 0 && (
                <button onClick={() => setPaused(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
            )}
        </div>
    );
}

function WorkshopMotion(
    {
        source,
        launch,
        showRecipes,
        paused,
        setPaused,
        choice,
        chooseMotion,
        rate,
        changeRate,
        setStep,
        quick,
        studio,
        close
    }: Workshop
) {
    function keep() {
        if (
            quick &&
            saveAnimation({ studio, item: source }, { ...quick.motion, clip: { ...quick.motion.clip, speed: rate } })
        ) {
            close();
        }
    }
    return (
        <MotionPicker
            launch={() => launch(true)}
            recipes={() => showRecipes(true)}
            item={source}
            paused={paused}
            toggle={() => setPaused(!paused)}
            choice={choice}
            choose={chooseMotion}
            speed={rate}
            changeSpeed={changeRate}
            swim={() => {
                chooseMotion(undefined);
                setStep(1);
            }}
            keep={keep}
        />
    );
}

function SwimSettings({ source, design, setDesign, recipe, change, setStep }: Workshop) {
    return (
        <div className="swim-settings">
            <SwimmerParts item={source} design={design} change={setDesign} />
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

function SwimRelease(
    { trial, studio, source, item, destination, issue, routes, chooseArea, drawingLoop, setDrawingLoop, route }:
        Workshop
) {
    if (!trial) {
        return;
    }
    const { world, fish, history } = trial;
    const view = studio.snapshot();
    const disabled = !!issue || view.busy || view.status !== 'Saved' || view.draftSaving || !!studio.room;
    function release(play: boolean) {
        void releaseCreation(studio, { destination, world, source, model: item, item: fish, play });
    }
    return (
        <>
            <ReleaseControls
                world={world}
                history={history}
                change={(positions) => routes.move(destination, positions)}
                chooseArea={typeof destination === 'string' ? undefined : () => chooseArea(destination)}
            />
            <SwimPath
                editing={drawingLoop}
                setEditing={setDrawingLoop}
                fish={fish}
                route={route}
                change={(points) => routes.change(points, history)}
                undo={routes.undo}
            />
            <span>{world.name} · {fish.swim.mode}</span>
            <small>
                {destination === view.world
                    ? 'Start on shore. Your original stays in Create.'
                    : 'Start on shore. Your original stays in ' + view.world.name + '.'}
            </small>
            {!!fish.disabledRules?.length && <small role="status">Reconnect missing rule targets in Build.</small>}
            {view.notice && <span role="status">{view.notice}</span>}
            <div className="release-actions">
                <button className="primary" disabled={disabled} onClick={() => release(true)}>Release fish</button>
                <button disabled={disabled} onClick={() => release(false)}>Place and build</button>
            </div>
        </>
    );
}
