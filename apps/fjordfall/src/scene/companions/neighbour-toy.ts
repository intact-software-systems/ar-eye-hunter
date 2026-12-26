import { materialFor } from '../../play/physics/material-physics.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { SceneStage } from '../rendering/scene-stage.ts';
import { pin, visible } from './attention-target.ts';

export interface Neighbours {
    readonly preferred?: string | null;
    readonly flyer?: boolean;
    readonly visitor: string;
    readonly resident: string;
    readonly friends: readonly string[];
}

export function harmless(item: WorldObject) {
    return !item.rules.length && !item.parts?.length && !item.abilities && !item.behavior &&
        !item.cargo && !item.physics && !item.worldEffect && !item.swim && !item.travelDesign &&
        !item.camera && !item.villagePart;
}

// Only lend the invitation a thumbnail. The original drawing stays in the scene.
export function neighbourToy(view: Pick<SceneStage, 'scene' | 'camera' | 'objects'>, pair: Neighbours) {
    const guest = view.objects.get(pair.visitor);
    const host = view.objects.get(pair.resident);
    if (!guest || !host || pair.preferred === null) {
        return;
    }
    let best = 5;
    let toy: WorldObject | undefined;
    for (const entry of view.objects.values()) {
        const { root, item } = entry;
        if (pair.preferred && pair.preferred !== item.id) {
            continue;
        }
        if (guest === entry || pair.friends.includes(item.id) || !root.visible || !harmless(item)) {
            continue;
        }
        const distance = Math.max(
            root.position.distanceTo(guest.root.position),
            root.position.distanceTo(host.root.position)
        );
        const score = pair.flyer && materialFor(item) === 'Metal' ? distance * .5 : distance;
        if (
            distance < 5 && score < best && pin(entry, view.camera) &&
            visible(entry, view)
        ) {
            toy = item;
            best = score;
        }
    }
    return toy;
}
