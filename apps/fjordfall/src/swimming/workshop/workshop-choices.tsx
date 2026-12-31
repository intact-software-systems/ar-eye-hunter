import {
    useCallback,
    useMemo,
    useState
} from 'react';

import { currentMovements } from '../../abilities/movement-power.ts';
import { RecipeEditor } from '../../abilities/recipes/recipe-editor.tsx';
import { LifeStage } from '../../controls/tricks/trick-stage.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { WorldChoices } from '../../terrain/world-choices.tsx';
import { MovementSpeed } from '../../world/build/physical-properties.tsx';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { FinEditor, startFinEdit } from '../fin-editor.tsx';
import { MotionPicker } from '../motion-picker.tsx';
import { PersonalityPicker } from '../personality-picker.tsx';
import { releaseDestinations, resolveSwimFit } from '../prepare-island.ts';
import { SwimArea } from '../release-position.tsx';
import { RestControls } from '../rest-controls.tsx';
import { SwimPreview } from '../swim-preview.tsx';
import { SwimRelease } from '../swim-release.tsx';
import { SwimmerParts } from '../swimmer-parts.tsx';
import type { Workshop, WorkshopProps } from './swim-workshop.tsx';

export function WorkshopChoices(
    {
        area,
        item,
        step,
        trial,
        routes,
        choose,
        studio,
        source,
        originalRoute,
        close,
        change,
        showRecipes,
        chooseMotion,
        setStep
    }: Workshop
) {
    if (area) {
        return (
            <SwimArea
                world={area}
                originalRoute={area === studio.snapshot().world && currentMovements(source).includes('Stay')
                    ? originalRoute
                    : undefined}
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

export function WorkshopControls(workshop: Workshop & { readonly finish: () => void; }) {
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
                    launch={(kind) => workshop.launch(kind ?? 'Choose')}
                    recipes={() => workshop.showRecipes(true)}
                    item={workshop.source}
                    previewing={!!workshop.previewWorld}
                    paused={workshop.paused}
                    toggle={() => {
                        workshop.finish();
                        workshop.setPaused(!workshop.paused);
                    }}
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
            studio={studio}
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

export function Awakening(
    { studio, item, finish }: Pick<WorkshopProps, 'studio' | 'item'> & { readonly finish: () => void; }
) {
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const hold = useCallback(() => {}, []);
    return (
        <div className="swim-window awakening">
            <LifeStage
                drawing={item}
                level={studio.graphics.level}
                reduced={reduced}
                reaction="Awaken"
                replay={0}
                onFinish={reduced ? hold : finish}
            />
            <strong role="status">Hello, {item.name}!</strong>
            <button onClick={finish}>{reduced ? 'See preview' : 'Skip awakening'}</button>
        </div>
    );
}

export function WorkshopPreview(
    {
        source,
        quick,
        trial,
        previewWorld,
        issue,
        rate,
        paused,
        setPaused,
        studio,
        step,
        drawingLoop,
        routes,
        finEdit,
        destination,
        replay
    }:
        & Workshop
        & { readonly replay?: () => void; }
) {
    const swimming = step !== 0 || !!finEdit;
    if (!swimming && studio.snapshot().archiving) {
        return (
            <div className="swim-window saving-drawing">
                <Thumbnail item={source} fit />
            </div>
        );
    }
    if (!previewWorld) {
        return swimming && issue
            ? <p role="alert">{issue}</p>
            : replay
            ? <button onClick={replay}>Replay awakening</button>
            : null;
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
                moveFish={step === 3 && !drawingLoop && trial
                    ? (water) => {
                        const history = trial.history;
                        routes.move(destination, [...history.slice(-31), { ...history.at(-1)!, ...water, site: -1 }]);
                    }
                    : undefined}
                editLoop={step === 3 && drawingLoop && trial
                    ? (points) => routes.change(points, trial.history)
                    : undefined}
            />
            {replay && <button className="replay-awakening" onClick={replay}>Replay awakening</button>}
            {trial?.size && <span className="swim-size">Swimming copy · {trial.size}</span>}
            {swimming && (
                <button onClick={() => setPaused(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
            )}
        </div>
    );
}

function SwimSettings({ source, editFin, design, setDesign, recipe, change, setStep, studio, item, choose }: Workshop) {
    const { world } = studio.snapshot();
    const fits = useMemo(() => !world.game && !!resolveSwimFit(world, item), [world, item]);
    return (
        <div className="swim-settings choose-swim">
            <div className="swim-details" role="region" aria-label="Swim settings" tabIndex={0}>
                <small className="swim-scroll-hint">Scroll for personality and speed ↓</small>
                {item.travelDesign?.wings && (
                    <small>Become fish, then hold Rise to fly over water. Dive to swim again.</small>
                )}
                {source.abilities?.enabled.some((name) => name === 'Drive' || name === 'Fly' || name === 'Float') &&
                    <small>The swimming copy keeps its parts. Your original keeps its travel controls.</small>}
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
                <MovementSpeed speed={recipe.speed} max={8} change={(speed) => change({ ...recipe, speed })} />
            </div>
            <div className="row">
                <button aria-pressed={!recipe.nearby} onClick={() => change({ ...recipe, nearby: false })}>
                    Free swim
                </button>
                <button aria-pressed={recipe.nearby} onClick={() => change({ ...recipe, nearby: true })}>
                    Stay nearby
                </button>
            </div>
            {!fits && <small>Your copy needs water. Choose a world or make a pond.</small>}
            <div className="swim-destination">
                {fits
                    ? (
                        <button className="primary" onClick={() => choose(world)}>
                            Place in water<small aria-hidden="true">{world.name}</small>
                        </button>
                    )
                    : (
                        <button onClick={() => choose('Blank world')}>
                            Make a pond<small aria-hidden="true">New editable world</small>
                        </button>
                    )}
                <button className={fits ? undefined : 'primary'} onClick={() => setStep(2)}>Choose world</button>
            </div>
        </div>
    );
}
