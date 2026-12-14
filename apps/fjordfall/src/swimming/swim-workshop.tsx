import { Waves } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { RecipeEditor } from '../abilities/recipe-editor.tsx';
import { designSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import { saveAnimation } from '../parts/animation-track.ts';
import { type Swimming, type SwimPoint } from '../play/swim.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { LaunchStudio } from '../world/launch-studio.tsx';
import { releaseCreation, type Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { MotionPicker, motionPreview, type QuickMotion } from './motion-picker.tsx';
import { PersonalityPicker } from './personality-picker.tsx';
import {
    hasReleaseSite,
    prepareIsland,
    releaseDestinations
} from './prepare-island.ts';
import { ReleaseControls, type ReleasePosition } from './release-position.tsx';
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

const emptyRoute: readonly SwimPoint[] = [];
const steps = ['Bring to life', 'Swim', 'Choose world', 'Release fish'] as const;
export function SwimWorkshop({ studio, item: source }: WorkshopProps) {
    const [launching, launch] = useState(false);
    const [choice, chooseMotion] = useState<QuickMotion>();
    const [rate, changeRate] = useState(1);
    const quick = useMemo(() => choice ? motionPreview(source, choice) : undefined, [source, choice]);
    const [design, setDesign] = useState<SwimmerDesign>();
    const item = useMemo(() => designSwimmer(source, design), [source, design]);
    const dialog = useRef<HTMLDialogElement>(null);
    const [drawingLoop, setDrawingLoop] = useState(false);
    const [step, setStep] = useState(0);
    const [personality, setPersonality] = useState<Swimming['personality']>('Curious');
    const [schedule, setSchedule] = useState<Swimming['schedule']>();
    const [speed, setSpeed] = useState(2);
    const [paused, setPaused] = useState(false);
    const [recipes, showRecipes] = useState(false);
    const [radius, setRadius] = useState(6);
    const [near, setNear] = useState(false);
    const [open, setOpen] = useState(false);
    const [destination, setDestination] = useState<Destination>('Archipelago');
    const [placements, setPlacements] = useState(new Map<Destination, readonly ReleasePosition[]>());
    const routes = useSwimRoutes(destination);
    const route = step === 3 ? routes.route : emptyRoute;
    function choose(name: Destination) {
        setDrawingLoop(routes.has(name));
        setDestination(name);
        setStep(3);
    }
    const prepared = useMemo(() => open && !choice ? prepareIsland({ studio, item }, destination) : undefined, [
        studio,
        item,
        open,
        choice,
        destination
    ]);
    const trial = useMemo(() => {
        if (!prepared?.island) {
            return;
        }
        const swim: Swimming = {
            mode: route.length ? 'Follow path' : near ? 'Stay nearby' : 'Free swim',
            personality,
            ...(schedule ? { schedule } : {}),
            radius,
            route
        };
        const history = (step === 3 && placements.get(destination)) ||
            [{ ...prepared.sites[0].water, site: 0, turns: prepared.fish.turns }];
        const { x, z, turns } = history.at(-1)!;
        const fish = { ...prepared.fish, x, z, turns, speed, swim };
        return {
            history,
            sites: prepared.sites,
            fish,
            world: { ...prepared.island, objects: [...prepared.island.objects, fish] }
        };
    }, [prepared, speed, near, radius, route, personality, schedule, step, placements, destination]);
    const world = trial?.world;
    const previewWorld = quick?.world ?? world;
    const issue = prepared?.error ?? (world && validateWorld(world)[0]);
    const view = studio.snapshot();
    const destinations = useMemo(
        () => releaseDestinations(view.worlds, view.world, !view.editing && !studio.room),
        [view.worlds, view.world, view.editing, studio.room]
    );
    const checkWater = useMemo(() => (world: typeof view.world) => hasReleaseSite(world, item), [item]);
    async function release(play: boolean) {
        if (!world || !trial || issue || studio.snapshot().busy) {
            return;
        }
        await releaseCreation(studio, { destination, world, item: trial.fish, play });
    }
    return (
        <>
            <button
                className="primary"
                onClick={() => {
                    chooseMotion(undefined);
                    showRecipes(false);
                    launch(false);
                    changeRate(1);
                    setDesign(undefined);
                    setStep(0);
                    routes.reset();
                    setPlacements(new Map());
                    setDestination('Archipelago');
                    setOpen(true);
                    setPaused(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
                    dialog.current!.showModal();
                }}
            >
                <Waves />Bring to life
            </button>
            <dialog aria-label="Bring to life" className="swim-workshop" ref={dialog} onClose={() => setOpen(false)}>
                {open && launching
                    ? (
                        <LaunchStudio
                            studio={studio}
                            source={source}
                            back={() => launch(false)}
                            cancel={() => dialog.current?.close()}
                        />
                    )
                    : (
                        <>
                            <div className="row">
                                <button
                                    onClick={() => {
                                        if (recipes) {
                                            showRecipes(false);
                                            return;
                                        }
                                        setDestination('Archipelago');
                                        step ? setStep(step - 1) : dialog.current!.close();
                                    }}
                                >
                                    Back
                                </button>
                                <strong>{recipes ? 'Motion recipes' : steps[step]}</strong>
                                <button onClick={() => dialog.current!.close()}>Cancel</button>
                            </div>
                            {open && recipes && (
                                <RecipeEditor
                                    studio={studio}
                                    item={source}
                                    close={() => dialog.current?.close()}
                                    swim={(recipe) => {
                                        setSpeed(recipe.speed);
                                        setPersonality(recipe.personality);
                                        setSchedule(recipe.schedule);
                                        setNear(recipe.nearby);
                                        setRadius(recipe.radius);
                                        showRecipes(false);
                                        chooseMotion(undefined);
                                        setStep(1);
                                    }}
                                />
                            )}
                            {!recipes && issue && <p role="alert">{issue}</p>}
                            {!recipes && open && previewWorld && (
                                <div className="swim-window">
                                    {!issue && (
                                        <SwimPreview
                                            world={previewWorld}
                                            clip={quick?.motion.clip}
                                            rate={rate}
                                            paused={paused}
                                            quality={studio.graphics.choice}
                                            placement={step === 3}
                                            editLoop={step === 3 && drawingLoop ? routes.change : undefined}
                                        />
                                    )}

                                    {step !== 0 && (
                                        <button onClick={() => setPaused(!paused)}>
                                            {paused ? 'Resume preview' : 'Pause preview'}
                                        </button>
                                    )}
                                </div>
                            )}
                            {!recipes && open && step === 0 && (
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
                                    keep={() => {
                                        if (
                                            quick &&
                                            saveAnimation({ studio, item: source }, {
                                                ...quick.motion,
                                                clip: { ...quick.motion.clip, speed: rate }
                                            })
                                        ) {
                                            dialog.current!.close();
                                        }
                                    }}
                                />
                            )}
                            {!recipes && world && trial && (
                                <>
                                    {step === 1 && (
                                        <div className="swim-settings">
                                            <SwimmerParts
                                                item={source}
                                                design={design}
                                                change={setDesign}
                                            />
                                            <PersonalityPicker value={personality} choose={setPersonality} />
                                            <RestControls schedule={schedule} change={setSchedule} />
                                            <label>
                                                Speed{' '}
                                                <input
                                                    type="range"
                                                    min={1}
                                                    max={8}
                                                    value={speed}
                                                    onChange={(event) => setSpeed(event.target.valueAsNumber)}
                                                />
                                                {speed} m/s
                                            </label>
                                            <div className="row">
                                                <button aria-pressed={!near} onClick={() => setNear(false)}>
                                                    Free swim
                                                </button>
                                                <button aria-pressed={near} onClick={() => setNear(true)}>
                                                    Stay nearby
                                                </button>
                                            </div>
                                            <button className="primary" onClick={() => setStep(2)}>Choose world</button>
                                        </div>
                                    )}
                                    {step === 2 && (
                                        <WorldChoices
                                            worlds={destinations}
                                            current={view.world.id}
                                            locked={false}
                                            open={choose}
                                            create={choose}
                                            checkWater={checkWater}
                                        />
                                    )}
                                    {step === 3 && (
                                        <>
                                            <ReleaseControls
                                                world={world}
                                                history={trial.history}
                                                sites={trial.sites}
                                                change={(history) => {
                                                    routes.move(trial.history.at(-1)!, history.at(-1)!);
                                                    setPlacements((previous) =>
                                                        new Map(previous).set(destination, history)
                                                    );
                                                }}
                                            />
                                            <SwimPath
                                                editing={drawingLoop}
                                                setEditing={setDrawingLoop}
                                                fish={trial.fish}
                                                route={route}
                                                change={routes.change}
                                                undo={routes.undo}
                                            />
                                            <span>{world.name} · {trial.fish.swim.mode}</span>
                                            <small>
                                                {destination === view.world
                                                    ? 'Start on shore. Your original stays in Create.'
                                                    : 'Start on shore. Your original stays in ' + view.world.name + '.'}
                                            </small>
                                            {view.notice && <span role="status">{view.notice}</span>}
                                            <div className="release-actions">
                                                <button
                                                    className="primary"
                                                    disabled={!!issue || view.busy || view.status !== 'Saved' ||
                                                        view.draftSaving}
                                                    onClick={() => release(true)}
                                                >
                                                    Release fish
                                                </button>
                                                <button
                                                    disabled={!!issue || view.busy || view.status !== 'Saved' ||
                                                        view.draftSaving}
                                                    onClick={() => release(false)}
                                                >
                                                    Place and build
                                                </button>
                                            </div>
                                        </>
                                    )}
                                </>
                            )}
                        </>
                    )}
            </dialog>
        </>
    );
}
