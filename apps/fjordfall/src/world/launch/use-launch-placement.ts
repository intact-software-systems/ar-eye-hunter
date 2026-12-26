import { useState } from 'react';

import type { CompanionMovement } from '../../play/companions/travelling-companion.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { starterTerrain } from '../../terrain/starter-terrain.ts';
import {
    createWorld,
    projectName,
    type FjordWorld,
    type WorldObject
} from '../fjord-world.ts';
import type { Destination } from '../release-creation.ts';
import { prepareLaunch, type LaunchKind } from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import { useLaunchRelease } from './launch-actions.tsx';
import type { LaunchChoice } from './launch-studio.tsx';

export function createLaunchWorld(studio: Studio, landscape: Terrain['landscape']): FjordWorld {
    return {
        ...createWorld(studio.nextId()),
        name: projectName(landscape, studio.snapshot().worlds),
        terrain: starterTerrain(landscape)
    };
}

export interface PlacementInput {
    readonly withoutWings?: true;
    readonly named: boolean;
    readonly studio: Studio;
    readonly kind: LaunchKind | undefined;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly companion: CompanionMovement | undefined;
}

export function useLaunchPlacement({ named, studio, kind, source, model, companion, withoutWings }: PlacementInput) {
    const [choice, setChoice] = useState<LaunchChoice>();
    const [error, report] = useState('');
    const { friendLocked, release, another } = useLaunchRelease(studio);
    function select(destination: Destination, action: 'water' | 'meet' | 'preview' = 'preview') {
        if (!kind) {
            return;
        }
        const world = typeof destination === 'string' ? createLaunchWorld(studio, destination) : destination;
        const initial = prepareLaunch({
            source: model,
            origin: named ? undefined : studio.snapshot().world,
            kind,
            destination: world,
            nextId: studio.nextId,
            companion
        });
        if (action === 'water' && (typeof initial === 'string' || 'issue' in initial || initial.surface !== 'Water')) {
            studio.message('No clear water for this companion. Try another area on the map.');
            return;
        }
        if (typeof initial === 'string') {
            report(initial);
            return;
        }
        report('');
        if (action === 'meet' && !('issue' in initial)) {
            release({ source, model, destination, withoutWings }, initial, true);
            return;
        }
        setChoice({ source, model, destination, withoutWings, initial });
    }
    return {
        friendLocked,
        another,
        choice,
        cancelPlacement: () => setChoice(undefined),
        error,
        select,
        clearError: () => report('')
    };
}
