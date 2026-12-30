import { useMemo, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import { useLaunchReturn } from '../../world/launch/launch-header.tsx';
import { paintMotion, type PaintedMotion } from './painted-motion.ts';
import { useTravelDraft, type TravelWorkshopProps } from './use-travel-draft.ts';
import { faceVehicle } from './vehicle-form.ts';
import { wheelCentres } from './wheel-pixels.ts';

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

export function useTravelEditor(props: TravelWorkshopProps) {
    const draft = useTravelDraft(props);
    const { model, change } = draft;
    const kitState = usePaintedKit(props, draft);
    const { painting, recordPainting } = kitState;
    const destination = useTravelLaunch(props, draft);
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
    return {
        ...draft,
        ...kitState,
        changeKit,
        revise,
        face,
        marking,
        mark,
        ...destination
    };
}

function useTravelLaunch(
    { studio, cancel, name, originalRoute }: TravelWorkshopProps,
    { model, view }: ReturnType<typeof useTravelDraft>
) {
    const [launching, launch] = useState<'here' | 'choose'>();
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
        launching,
        launch,
        button,
        testCart,
        perchRoute: name === 'Fly' && view.world.terrain && !view.world.game && !view.editing && !studio.room
            ? originalRoute
            : undefined,
        previewHere: view.world.game ? undefined : () => {
            remember();
            launch('here');
        },
        chooseWorld
    };
}
