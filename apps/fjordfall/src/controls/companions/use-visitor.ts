import {
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { adventureFor } from '../../games/create-adventure.ts';
import { companionAppearance, restingFriends } from '../../scene/companions/homes/companion-homes.ts';
import { growthStage, type CompanionBond } from '../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { CompanionSession } from './use-play-companion.ts';

interface Visit {
    readonly allowed: boolean;
    readonly here: boolean;
    readonly drawing: WorldObject | undefined;
    readonly bond: CompanionBond | undefined;
    readonly friends: readonly CompanionBond[];
    readonly adventure: ReturnType<typeof adventureFor>;
}

export function useVisitor(session: CompanionSession, visitProps: Visit) {
    const { studio, solo, scene, reset } = session;
    const { allowed, here, drawing, bond } = visitProps;
    const { world } = studio.snapshot();
    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const withoutWings = bond?.withoutWings;
    const house = bond?.house;
    const resting = useCabins(scene, world, visitProps);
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
            movement: preference,
            withoutWings,
            resting: resting?.passive
        });
        active.current = !!item || !!resting?.passive.length;
        setVisit({ world, item });
    }, [allowed, solo, reset, travelling, preference, withoutWings, here, drawing, world, resting]);
    useEffect(() => {
        if (!allowed || visit?.world !== world) {
            return;
        }
        const { item } = visit;
        const display = item && companionAppearance(item, restingInside, growth);
        const objects = resting?.objects ?? world.objects;
        scene.show(
            display ? [...objects.filter((other) => other.id !== display.id), display] : objects,
            '',
            false
        );
    }, [allowed, scene, visit, restingInside, growth, world, resting]);
    return visit?.world === world ? visit.item?.id : undefined;
}

interface CompanionStatus {
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly present: boolean;
    readonly waiting: boolean;
}

export function companionStatus({ bond, busy, present, waiting }: CompanionStatus) {
    if (busy) {
        return 'Saving…';
    }
    if (!bond.travelling) {
        if (bond.outing) {
            if ('post' in bond.outing) {
                return bond.outing.paused ? 'Deliveries paused' : 'Post route';
            }
            return bond.outing.paused ? 'Walks paused' : 'Walks near home';
        }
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

function useCabins(
    scene: CompanionSession['scene'],
    world: FjordWorld,
    { allowed, adventure, friends, here, drawing, bond }: Visit
) {
    const travelling = bond?.travelling;
    const house = bond?.house;
    const resting = useMemo(() => allowed && !adventure ? restingFriends(world, friends) : undefined, [
        allowed,
        adventure,
        world,
        friends
    ]);
    useEffect(() => {
        if (!resting) {
            return;
        }
        const remove = resting.cabins.map(({ drawing, house }) => scene.placeCompanionHome(drawing, house));
        return () => remove.forEach((close) => close());
    }, [resting, scene]);
    useEffect(() => {
        if (allowed && !adventure && here && drawing && house) {
            return scene.placeCompanionHome(drawing, house, travelling);
        }
    }, [allowed, adventure, here, drawing, house, scene, travelling]);
    return resting;
}
