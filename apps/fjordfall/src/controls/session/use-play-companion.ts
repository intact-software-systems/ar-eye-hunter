import {
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type RefObject
} from 'react';
import type { ExplorerGesture } from '../../play/explorer-gesture.ts';
import { meetingPlace } from '../../play/playground-friends.ts';
import type { CompanionTrick } from '../../world/companion-choice.ts';

import { adventureFor } from '../../games/create-adventure.ts';
import type { RoutineStop } from '../../play/companion-routine.ts';
import { rotateOffset } from '../../play/physics/transport-contact.ts';
import type { SoloPlay } from '../../play/solo-play.ts';
import { companionAppearance, restingFriends } from '../../scene/companion-homes.ts';
import { companionEncounter, companionReaction } from '../../scene/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { growthStage, type CompanionBond, type CompanionChoice } from '../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';

interface CompanionSession {
    readonly onFoot: boolean;
    readonly quiet: boolean;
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
    const { bond, busy, forgetFailed, conflict } = memory;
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
    const [lesson, offer] = useState<CompanionTrick>();
    const watching = allowed && !adventure && session.onFoot && visitor && travelling && !waitingForWater;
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
        return { studio, forgetFailed, conflict, busy, drawing: undefined } as const;
    }
    if (!allowed || !bond) {
        return;
    }

    const location = { drawing, home, here, world, worlds, encounter };
    const status = companionStatus({ bond, busy, present, waiting });
    return {
        adventure,
        demonstrate,
        lesson: watching && (bond.tricks?.length ?? 0) < 3 &&
                !bond.tricks?.some((trick) => trick.name.toLowerCase() === lesson?.name.toLowerCase())
            ? lesson
            : undefined,
        dismissLesson: () => offer(undefined),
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

function useGarden({ studio, scene }: CompanionSession, allowed: boolean, { bond, friends }: CompanionChoice.Roster) {
    const { world } = studio.snapshot();
    const garden = bond?.garden;
    const cabin = !!bond?.house;
    const current = bond?.world === world.id ? bond.object : undefined;
    useEffect(() => {
        if (!allowed || !current || !garden) {
            return;
        }
        const drawing = world.objects.find((item) => item.id === current);
        if (drawing) {
            return scene.plantGarden(drawing, garden, cabin);
        }
    }, [allowed, current, garden, cabin, world, scene]);
    useEffect(() => {
        if (!allowed) {
            return;
        }
        const remove: Array<() => void> = [];
        for (const friend of friends) {
            if (friend.world === world.id && friend.garden) {
                const drawing = world.objects.find((item) => item.id === friend.object);
                if (drawing) {
                    remove.push(scene.plantGarden(drawing, friend.garden, !!friend.house));
                }
            }
        }
        return () => remove.forEach((clear) => clear());
    }, [scene, world, friends, allowed]);
}

export function postHomes(world: FjordWorld, friends: readonly CompanionBond[]) {
    return world.objects.filter((item) =>
        friends.some((friend) => friend.house && friend.world === world.id && friend.object === item.id)
    );
}

function useRoutines({ studio, solo, reset }: CompanionSession, allowed: boolean, memory: CompanionChoice.Roster) {
    const { bond } = memory;
    const { world } = studio.snapshot();
    useEffect(() => {
        if (!allowed || !solo.current) {
            return;
        }
        const places = new Map<string, RoutineStop>();
        const paused = new Set<string>();
        const roster = bond ? [bond, ...memory.friends] : [];
        const homes = postHomes(world, roster);
        for (const friend of roster) {
            if (friend.world !== world.id || friend.travelling || !friend.outing) {
                continue;
            }
            if (friend.outing.paused) {
                paused.add(friend.object);
            }
            else if ('post' in friend.outing) {
                const { post } = friend.outing;
                const home = homes.find((item) => item.id === post);
                if (home) {
                    const offset = rotateOffset(home.turns * Math.PI / 2, 0, 1);
                    places.set(friend.object, { post, x: home.x + offset.x, z: home.z + offset.z });
                }
            }
            else {
                places.set(friend.object, {
                    ...friend.outing,
                    movement: friend.movement ?? 'Ground',
                    personality: friend.personality ?? 'Curious'
                });
            }
        }
        const game = bond?.game;
        const place = meetingPlace(game, world);
        if (bond?.travelling && game && place) {
            const peer = memory.friends.find((entry) => entry.world === game.world && entry.object === game.peer);
            if (peer && !peer.outing) {
                places.set(peer.object, {
                    ...place,
                    personality: peer.personality,
                    movement: peer.movement ?? 'Ground'
                });
            }
        }
        solo.current.setRoutines(places, paused);
    }, [allowed, solo, world, reset, bond, memory.friends]);
}

interface Visit {
    readonly allowed: boolean;
    readonly here: boolean;
    readonly drawing: WorldObject | undefined;
    readonly bond: CompanionBond | undefined;
    readonly friends: readonly CompanionBond[];
    readonly adventure: ReturnType<typeof adventureFor>;
}
function useVisitor(
    { studio, solo, scene, reset }: CompanionSession,
    { allowed, here, drawing, bond, adventure, friends }: Visit
) {
    const { world } = studio.snapshot();
    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const withoutWings = bond?.withoutWings;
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

function companionStatus({ bond, busy, present, waiting }: CompanionStatus) {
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
