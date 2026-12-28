import {
    useCallback,
    useEffect,
    useMemo,
    useState
} from 'react';

import { setAbility } from '../../abilities/ability.ts';
import type { Gait, TravelControl } from '../../abilities/travel/travel-design.ts';
import { designSwimmer, type SwimmerDesign } from '../../drawing/swimmer-design.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { toSwimEditWorld } from '../edit-swimming.tsx';
import { motionPreview, type QuickMotion } from '../motion-picker.tsx';
import { prepareIsland, swimTrial } from '../prepare-island.ts';
import type { SessionProps, Workshop } from './swim-workshop.tsx';
import { useWorkshopNavigation } from './use-workshop-navigation.ts';

// The source keeps its dry controls. The copy can start a different movement.
export function withoutTravelControls(item: WorldObject) {
    let copy = item;
    for (const name of item.abilities?.enabled ?? []) {
        if (name === 'Fly' || name === 'Drive' || name === 'Float') {
            copy = setAbility(copy, name, false);
        }
    }
    return copy;
}

export function useWorkshop(props: SessionProps) {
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
        originalRoute: props.fromPaper ? 'Make 3D → Place preview' : 'Place preview',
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

export function useGreeting(workshop: Workshop) {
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

export function useAutomaticReturn({ trial, step, destination, recipe, design, route, park }: Workshop) {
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
