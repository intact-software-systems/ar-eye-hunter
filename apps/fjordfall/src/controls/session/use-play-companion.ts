import {
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type RefObject
} from 'react';

import { adventureFor } from '../../games/create-adventure.ts';
import type { SoloPlay } from '../../play/solo-play.ts';
import { fitInsideHouse } from '../../scene/companion-house.ts';
import { companionEncounter, companionReaction } from '../../scene/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { growthStage, type CompanionBond } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';

interface CompanionSession {
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly solo: RefObject<SoloPlay | undefined>;
    readonly reset: number;
    readonly demo: boolean;
    readonly waitingForWater: boolean;
}

export function usePlayCompanion(session: CompanionSession) {
    const { studio, scene, reset, demo, waitingForWater } = session;
    const choice = studio.companion;
    const memory = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const { bond, busy, forgetFailed } = memory;
    const { world, testing, worlds } = studio.snapshot();
    const adventure = adventureFor(world);
    const allowed = !demo && !studio.room && (!world.game || !!adventure) && !testing;
    const here = world.id === bond?.world;
    const home = here ? world : worlds.find((slot) => slot.id === bond?.world && !slot.game);
    const drawing = home?.objects.find((item) => item.id === bond?.object);

    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const visitor = useVisitor(session, { allowed, here, drawing, bond, adventure });
    const present = !!visitor;
    const waiting = !!travelling && preference === 'Swim' && waitingForWater && !!drawing;
    const encounter = companionEncounter({
        travelling: !!travelling,
        waiting,
        present,
        adventure: !!adventure,
        resident: !!scene.nearResident,
        here
    });
    const personality = bond?.personality ?? 'Curious';
    useEffect(() => {
        if (allowed && visitor && !waiting) {
            return scene.greetCompanion(visitor, companionReaction(personality, encounter));
        }
    }, [scene, allowed, visitor, waiting, personality, encounter, reset, world, travelling]);
    if (allowed && forgetFailed) {
        return { studio, forgetFailed, busy, drawing: undefined } as const;
    }
    if (!allowed || !bond) {
        return;
    }

    const location = { drawing, home, here, world, worlds, encounter };
    const status = companionStatus({ bond, busy, present, waiting });
    return {
        adventure,
        bond,
        busy,
        temporary: memory.temporary,
        ...location,
        visitor,
        studio,
        forgetFailed,
        waiting,
        status
    };
}

interface Visit {
    readonly allowed: boolean;
    readonly here: boolean;
    readonly drawing: WorldObject | undefined;
    readonly bond: CompanionBond | undefined;
    readonly adventure: ReturnType<typeof adventureFor>;
}
function useVisitor(
    { studio, solo, scene, reset }: CompanionSession,
    { allowed, here, drawing, bond, adventure }: Visit
) {
    const { world } = studio.snapshot();
    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const house = bond?.house;
    useEffect(() => {
        if (allowed && !adventure && here && drawing && house) {
            return scene.placeCompanionHome(drawing, house);
        }
    }, [allowed, adventure, here, drawing, house, scene]);
    const restingInside = !!house && here && !travelling;
    const [visit, setVisit] = useState<{ world: typeof world; item: WorldObject | undefined; }>();
    const growth = bond && growthStage(bond);
    const active = useRef(false);
    useEffect(() => {
        if (!allowed || !solo.current || (travelling === undefined && !active.current)) {
            return;
        }
        const item = solo.current.setCompanion({
            home: drawing,
            travelling: travelling ?? false,
            here,
            movement: preference
        });
        active.current = !!item;
        setVisit({ world, item });
    }, [allowed, solo, reset, travelling, preference, here, drawing, world]);
    useEffect(() => {
        if (!allowed || visit?.world !== world) {
            return;
        }
        const { item } = visit;
        const model = item && restingInside ? fitInsideHouse(item, growth) : item;
        const display = model && growth ? { ...model, growth } : model;
        scene.show(
            display ? [...world.objects.filter((other) => other.id !== display.id), display] : world.objects,
            '',
            false
        );
    }, [allowed, scene, visit, restingInside, growth, world]);
    return visit?.world === world ? visit.item?.id : undefined;
}

interface CompanionStatus {
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly present: boolean;
    readonly waiting: boolean;
}

function companionStatus({ bond, busy, present, waiting }: CompanionStatus) {
    if (busy) {
        return 'Saving…';
    }
    if (!bond.travelling) {
        return 'At home';
    }
    if (waiting) {
        return 'Waiting for water. Try deep water in Archipelago or choose Ground or Fly.';
    }
    if (!present) {
        return 'No space nearby. Try again in a clear spot.';
    }
    return bond.movement === 'Fly'
        ? 'Flying with you'
        : bond.movement === 'Swim'
        ? 'Swimming with you'
        : 'Following you';
}
