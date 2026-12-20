import { useEffect, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionButtons } from '../actions/action-buttons.tsx';
import type { PlayControls } from '../play-session.tsx';

export interface Actions extends PlayControls {
    readonly occupied: WorldObject | undefined;
}
export function useCreationActions(controls: Actions) {
    const { props, session, canAdjust, mode } = controls;
    const { studio } = props;
    const { hud, remember } = session;
    const { world } = props.demo ?? studio.snapshot();
    const { occupied } = controls;

    const focus = hud.focus && world.objects.find((item) => item.id === hud.focus);
    const [shaping, shape] = useState<WorldObject>();
    const quick = canAdjust && !world.game && !hud.driving && !mode && !occupied && focus && !focus.swim;
    const [reaction, respond] = useState('');
    useEffect(() => {
        if (reaction) {
            const id = window.setTimeout(() => respond(''), 1700);
            return () => window.clearTimeout(id);
        }
    }, [reaction]);
    function keep(preview: WorldObject) {
        if (!shaping || focus !== shaping || !quick || !remember()) {
            return 'Stand near the creation and try again.';
        }
        const issue = studio.shapeInPlay(shaping, preview);
        if (!issue) {
            respond('Reshaped ' + shaping.name);
            session.restart();
        }
        else {
            props.returnToPlay?.clear();
        }
        return issue;
    }
    function edit(id: string, kind?: 'move' | 'copy') {
        remember(id);
        studio.mode('Build');
        studio.select(id);
        if (kind) {
            studio.beginPlacement(kind);
        }
        else {
            void studio.editCreation();
        }
    }
    return { focus, quick, editing: shaping, shape, keep, edit, reaction };
}
export function FocusActions(
    { controls, actions }: { controls: Actions; actions: ReturnType<typeof useCreationActions>; }
) {
    const { props, session, occupied, canAdjust, mode, watch } = controls;
    const { input, hud } = session;
    const { world } = props.demo ?? props.studio.snapshot();
    const { focus, quick, shape, edit } = actions;
    return (
        <ActionButtons
            input={input}
            hud={hud}
            occupied={occupied}
            flight={canAdjust && !world.game && !hud.driving && ((!controls.quiet && !mode) || mode === 'Fly')
                ? () => watch(mode ? undefined : 'Fly')
                : undefined}
            context={focus
                ? {
                    item: focus,
                    worldId: world.id,
                    shape: quick
                        ? {
                            canvas: props.canvas,
                            scene: props.scene,
                            open: () => shape(focus),
                            place: (kind) => edit(focus.id, kind)
                        }
                        : undefined,
                    edit: () => edit(focus.id)
                }
                : undefined}
        />
    );
}
