import { useState } from 'react';

import type { SwimPoint } from '../../play/swimming/swim.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { Destination } from '../../world/release-creation.ts';
import { startFinEdit, type FinEdit } from '../fin-editor.tsx';
import type { SwimReturn } from '../parked-swim.ts';
import { moveLoop, type ReleasePosition } from '../release-position.tsx';

interface SwimHistory {
    readonly placements: readonly ReleasePosition[];
    readonly loops: readonly (readonly SwimPoint[])[];
}

const empty: SwimHistory = { placements: [], loops: [] };
const emptyRoute: readonly SwimPoint[] = [];

export function useWorkshopNavigation(
    source: WorldObject,
    editing: boolean,
    { close, resume }: { close: () => void; resume: SwimReturn | undefined; }
) {
    const [finEdit, editFin] = useState<FinEdit | undefined>(() => editing ? startFinEdit(source) : undefined);
    const [launching, launch] = useState<'Companion' | 'Choose' | 'Boat' | 'Building'>();
    const [recipes, showRecipes] = useState(false);
    const [step, setStep] = useState(resume ? 3 : 0);
    const [area, chooseArea] = useState<FjordWorld>();
    const navigation = useDestination(resume, setStep, chooseArea);
    const { destination, routes, setDestination } = navigation;
    function back() {
        if (finEdit && !editing) {
            editFin(undefined);
        }
        else if (area) {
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

    const releasing = step === 3;
    return {
        target: releasing ? destination : 'Preview' as const,
        route: releasing ? routes.route : emptyRoute,
        history: releasing ? routes.placements(destination) : empty.placements,
        finEdit,
        editFin,
        launching,
        launch,
        recipes,
        showRecipes,
        step,
        setStep,
        area,
        chooseArea,
        destination,
        drawingLoop: navigation.drawingLoop,
        setDrawingLoop: navigation.setDrawingLoop,
        routes,
        choose: navigation.choose,
        back
    };
}

function useSwimRoutes(destination: Destination, resume: SwimReturn | undefined) {
    const [worlds, setWorlds] = useState(() =>
        new Map<Destination, SwimHistory>(
            resume
                ? [[destination, { placements: [resume.position], loops: resume.route.length ? [resume.route] : [] }]]
                : []
        )
    );
    const current = worlds.get(destination) ?? empty;
    function save(name: Destination, history: SwimHistory) {
        setWorlds((previous) => new Map(previous).set(name, history));
    }
    return {
        route: current.loops.at(-1) ?? emptyRoute,
        placements: (name: Destination) => worlds.get(name)?.placements ?? empty.placements,
        has: (name: Destination) => !!worlds.get(name)?.loops.length,
        change(points: readonly SwimPoint[], placements: readonly ReleasePosition[]) {
            save(destination, { placements, loops: points.length ? [...current.loops.slice(-63), points] : [] });
        },
        undo() {
            save(destination, { ...current, loops: current.loops.slice(0, -1) });
        },
        move(name: Destination, placements: readonly ReleasePosition[]) {
            const previous = worlds.get(name) ?? empty;
            const from = previous.placements.at(-1);
            const to = placements.at(-1)!;
            const loops = from ? previous.loops.map((points) => moveLoop(points, from, to)) : previous.loops;
            save(name, { placements, loops });
        }
    };
}

function useDestination(
    resume: SwimReturn | undefined,
    setStep: (step: number) => void,
    chooseArea: (area: FjordWorld | undefined) => void
) {
    const [destination, setDestination] = useState<Destination>(resume?.destination ?? 'Archipelago');
    const [drawingLoop, setDrawingLoop] = useState(!!resume?.route.length);
    const routes = useSwimRoutes(destination, resume);
    function choose(name: Destination) {
        setDrawingLoop(routes.has(name));
        setDestination(name);
        chooseArea(undefined);
        setStep(3);
    }
    return { destination, drawingLoop, setDrawingLoop, routes, setDestination, choose };
}
