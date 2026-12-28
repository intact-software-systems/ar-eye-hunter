import { useEffect, useEffectEvent, useState } from 'react';

import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { registerActorTap } from '../encounters/register-actor-tap.ts';
import type { PlayControls } from '../play-session.tsx';

export function usePlaySelection({ props, session }: PlayControls, available: boolean) {
    const { input, companion, hud } = session;
    const [items, select] = useState<readonly WorldObject[]>([]);
    const tap = useEffectEvent((point: GroundPoint) => {
        const ids = props.scene.pickCreations(point);
        if (
            !ids.length || hud.shore?.id === ids[0] ||
            companion && 'visitor' in companion && companion.visitor === ids[0]
        ) {
            return;
        }
        const { world } = props.studio.snapshot();
        const targets = ids.map((id) => world.objects.find((item) => item.id === id));
        if (targets[0]) {
            select(targets.filter((item) => !!item));
        }
    });
    useEffect(() => {
        if (available) {
            return registerActorTap(
                props.canvas,
                tap,
                () => !input.previewing && !input.steering && !document.querySelector('dialog[open]')
            );
        }
    }, [available, props.canvas, input]);
    return { items, select };
}
