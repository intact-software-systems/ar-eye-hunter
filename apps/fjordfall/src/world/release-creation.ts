import { jsonEquals } from '@shared/repository/state-utils.ts';

import { setAbility } from '../abilities/ability.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { LibraryVersion } from '../library/library-version.ts';
import type { PartPose } from '../parts/animation.ts';
import type { CompanionMovement } from '../play/travelling-companion.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import {
    createWorld,
    type FjordWorld,
    type WorldObject
} from './fjord-world.ts';
import type { Studio } from './studio.ts';

export type Destination = Terrain['landscape'] | FjordWorld;

interface Release {
    readonly wake?: { readonly world: FjordWorld; readonly draft?: WorldObject; readonly pose: PartPose; };
    readonly destination: Destination;
    readonly world: FjordWorld;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly item: WorldObject;
    readonly companion?: CompanionMovement;
    readonly withoutWings?: true;
    readonly play: boolean | 'Become' | 'Ashore';
}

export async function releaseCreation(
    studio: Studio,
    { destination, world, source, model, item, play, companion, withoutWings, wake }: Release
) {
    const view = studio.snapshot();
    if (
        studio.room || studio.savingPlacement || view.busy || view.status !== 'Saved' || view.draftSaving ||
        view.mode !== (wake ? 'Draw' : 'Create') ||
        view.editing
    ) {
        return;
    }
    if (view.draftNotice) {
        studio.message('Check the workspace warning before releasing your creation.');
        return;
    }
    const drawing = wake ? wake.world.sketch : view.draftSource;
    const stale = wake
        ? wake.world !== view.world || wake.draft !== view.draft || (view.draft && !studio.draftMatchesDrawing)
        : source !== view.draft;
    if (stale || !drawing || !jsonEquals(drawing, view.world.sketch)) {
        studio.message('The drawing changed. Open Draw and try Make 3D again.');
        return;
    }
    const fresh = typeof destination === 'string';
    if (!fresh && destination !== view.world && !view.worlds.includes(destination)) {
        studio.message('This world changed. Choose a destination again.');
        return;
    }
    const target = fresh ? { ...world, objects: [] } : destination;
    // Follow belongs to the visit. Forgetting or changing companions leaves the drawing at home.
    const placed = companion ? setAbility(item, 'Follow', false) : item;
    const draft = createPlacementDraft(
        companion ? setAbility(model, 'Follow', false) : model,
        drawing,
        studio.nextId()
    );
    const saved = await studio.saveRelease(
        { target, item: placed, draft, intent: fresh ? 'create' : 'update' },
        !!play
    );
    if (play && saved && studio.snapshot().world === saved) {
        if (companion) {
            const home = {
                world: saved.id,
                object: item.id,
                travelling: true,
                ...(companion === 'Fly' && withoutWings ? { withoutWings } : {})
            };
            void studio.companion.choose(companion === 'Ground' ? home : { ...home, movement: companion });
        }
        if (wake) {
            studio.mode('Play', { visit: item.id, action: play === true ? undefined : play, wake: wake.pose });
        }
        else {
            studio.mode('Play', play === true ? item.id : { visit: item.id, action: play });
        }
    }
}

export function createPlacementDraft(model: WorldObject, sketch: Drawing, id: string): Omit<LibraryVersion, 'id'> {
    const { libraryVersion, ...creation } = model;
    return {
        format: 1,
        kind: 'Draft',
        folder: 'My creations',
        parent: '',
        world: { ...createWorld(id), name: creation.name, sketch, objects: [creation] }
    };
}
