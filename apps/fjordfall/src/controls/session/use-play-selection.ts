import { useEffect, useEffectEvent, useState } from 'react';

import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { registerActorTap } from '../encounters/register-actor-tap.ts';
import type { PlayControls } from '../play-session.tsx';

export function usePlaySelection({ props, session, canAdjust, quiet }: PlayControls) {
    const { studio } = props;
    const { world } = props.demo ?? studio.snapshot();
    const { input, companion, hud } = session;
    const available = canAdjust && !world.game && session.onFoot && !hud.loose?.mode && !quiet;
    const [items, select] = useState<readonly WorldObject[]>([]);
    const tap = useEffectEvent((point: GroundPoint) => {
        const ids = props.scene.pickCreations(point);
        if (
            !ids.length || hud.shore?.id === ids[0] ||
            companion && 'visitor' in companion && companion.visitor === ids[0]
        ) {
            return;
        }
        const current = studio.snapshot().world;
        const targets = ids.map((id) => current.objects.find((item) => item.id === id));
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
    const nearby = world.objects.find((item) => item.id === hud.focus);
    const focus = items[0] ?? nearby;
    const parked = canAdjust && studio.unfinishedWork === 'Build';
    const suspended = available && !parked ? studio.snapshot().editing : undefined;
    const editable = available && !parked && !suspended;
    const quick = available && !parked && focus && nearby === focus && !focus.swim && suspended?.id !== focus.id;
    const editLabel = parked
        ? 'Back to placement'
        : !suspended
        ? 'Edit creation'
        : suspended.id === focus?.id
        ? 'Resume edit'
        : 'Resume editing ' + suspended.name;
    return { items, select, focus, available, editable, quick, suspended, editLabel };
}
