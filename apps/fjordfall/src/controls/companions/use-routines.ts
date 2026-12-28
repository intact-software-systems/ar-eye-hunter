import { useEffect } from 'react';

import type { RoutineStop } from '../../play/companions/companion-routine.ts';
import { meetingPlace } from '../../play/companions/playground-friends.ts';
import { rotateOffset } from '../../play/physics/transport-contact.ts';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { CompanionChoice } from '../../world/companion-choice.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import type { CompanionSession } from './use-play-companion.ts';

export function useRoutines(
    { studio, solo, reset }: CompanionSession,
    allowed: boolean,
    memory: CompanionChoice.Roster
) {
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

export function postHomes(world: FjordWorld, friends: readonly CompanionBond[]) {
    return world.objects.filter((item) =>
        friends.some((friend) => friend.house && friend.world === world.id && friend.object === item.id)
    );
}
