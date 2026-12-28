import {
    useEffect,
    useState,
    useSyncExternalStore,
    type RefObject
} from 'react';

import { adventureFor } from '../../games/create-adventure.ts';
import type { ExplorerGesture } from '../../play/explorer-gesture.ts';
import type { SoloPlay } from '../../play/solo-play.ts';
import { companionEncounter, companionReaction } from '../../scene/companions/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { CompanionBond, CompanionTrick } from '../../world/companion-choice.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { useGarden } from './use-garden.ts';
import { useRoutines } from './use-routines.ts';
import { companionStatus, useVisitor } from './use-visitor.ts';

export interface CompanionSession {
    readonly onFoot: boolean;
    readonly quiet: boolean;
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly solo: RefObject<SoloPlay | undefined>;
    readonly reset: number;
    readonly demo: boolean;
    readonly waitingForWater: boolean;
}

export type ActiveCompanion = Extract<ReturnType<typeof usePlayCompanion>, { bond: CompanionBond; }>;

export function usePlayCompanion(session: CompanionSession) {
    const { studio } = session;
    const choice = studio.companion;
    const memory = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const { bond, busy, forgetFailed, conflict } = memory;
    const { allowed, location, lesson, visitor, waiting, adventure } = useEncounter(session, memory);
    if (allowed && forgetFailed) {
        return { studio, forgetFailed, conflict, busy, drawing: undefined } as const;
    }
    if (!allowed || !bond) {
        return;
    }

    const status = companionStatus({ bond, busy, present: !!visitor, waiting });
    return {
        adventure,
        ...lesson,
        bond,
        friends: memory.friends,
        onFoot: session.onFoot,
        quiet: session.quiet,
        solo: session.solo,
        busy,
        temporary: memory.temporary,
        conflict,
        ...location,
        visitor,
        studio,
        forgetFailed,
        waiting,
        status
    };
}

function useEncounter(session: CompanionSession, memory: ReturnType<Studio['companion']['snapshot']>) {
    const { bond } = memory;
    const { studio, scene, reset, demo, waitingForWater } = session;
    const { world, testing, worlds } = studio.snapshot();
    const adventure = adventureFor(world);
    const allowed = !demo && !studio.room && (!world.game || !!adventure) && !testing;
    const here = world.id === bond?.world;
    const home = here ? world : worlds.find((slot) => slot.id === bond?.world && !slot.game);
    const drawing = home?.objects.find((item) => item.id === bond?.object);

    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const visitor = useVisitor(session, { allowed, here, drawing, bond, adventure, friends: memory.friends });
    useRoutines(session, allowed && !adventure, memory);
    useGarden(session, allowed && !adventure, memory);
    const present = !!visitor;
    const lesson = useLesson(session, {
        bond,
        world,
        visitor,
        watching: !!(allowed && !adventure && session.onFoot && visitor && travelling && !waitingForWater)
    });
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
    const location = { drawing, home, here, world, worlds, encounter };
    return { allowed, location, lesson, visitor, waiting, adventure };
}

interface Observation {
    readonly bond: CompanionBond | undefined;
    readonly world: FjordWorld;
    readonly visitor: string | undefined;
    readonly watching: boolean;
}

function useLesson({ scene, reset }: CompanionSession, { bond, world, visitor, watching }: Observation) {
    const [lesson, offer] = useState<CompanionTrick>();
    useEffect(() => {
        offer(undefined);
    }, [bond, world, reset, watching, visitor]);
    useEffect(() => {
        if (watching && visitor && lesson) {
            return scene.introduceFriends({
                id: visitor,
                reaction: 'Bounce',
                exchange: { resident: false, trick: lesson }
            }, () => {});
        }
    }, [watching, visitor, scene, lesson]);
    function demonstrate(name: ExplorerGesture) {
        if (watching) {
            offer({ name, moves: name === 'Wave' ? ['Wiggle'] : name === 'Celebrate' ? ['Hop', 'Spin'] : ['Hop'] });
        }
    }
    return {
        demonstrate,
        lesson: watching && (bond?.tricks?.length ?? 0) < 3 &&
                !bond?.tricks?.some((trick) => trick.name.toLowerCase() === lesson?.name.toLowerCase())
            ? lesson
            : undefined,
        dismissLesson: () => offer(undefined)
    };
}
