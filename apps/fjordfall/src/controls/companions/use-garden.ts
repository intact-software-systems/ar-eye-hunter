import { useEffect } from 'react';

import type { CompanionChoice } from '../../world/companion-choice.ts';
import type { CompanionSession } from './use-play-companion.ts';

export function useGarden(
    { studio, scene }: CompanionSession,
    allowed: boolean,
    { bond, friends }: CompanionChoice.Roster
) {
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
