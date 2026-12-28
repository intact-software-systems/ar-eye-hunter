import { useEffect, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionButtons } from '../actions/action-buttons.tsx';
import type { CreationContext } from '../actions/context-actions.tsx';
import type { PlayControls } from '../play-session.tsx';
import { usePlaySelection } from './use-play-selection.ts';

export interface Actions extends PlayControls {
    readonly occupied: WorldObject | undefined;
}
export function useCreationActions(controls: Actions) {
    const { props, session, canAdjust } = controls;
    const { studio } = props;
    const { hud, remember } = session;
    const { world } = props.demo ?? studio.snapshot();

    const available = canAdjust && !world.game && session.onFoot && !hud.loose?.mode && !controls.quiet;
    const { items, select } = usePlaySelection(controls, available);
    const nearby = world.objects.find((item) => item.id === hud.focus);
    const focus = items[0] ?? nearby;
    const [shaping, shape] = useState<WorldObject>();
    const parked = canAdjust && studio.unfinishedWork === 'Build';
    const editable = available && !parked;
    const quick = editable && focus && nearby === focus && !focus.swim;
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
    function edit(id: string, kind?: 'move' | 'copy' | 'powers') {
        remember(id);
        studio.mode('Build');
        if (studio.snapshot().pending) {
            return;
        }
        studio.select(id);
        if (kind === 'powers') {
            void studio.editPowers();
        }
        else if (kind) {
            studio.beginPlacement(kind);
        }
        else {
            void studio.editCreation();
        }
    }
    return { focus, items, select, available, editable, parked, quick, editing: shaping, shape, keep, edit, reaction };
}
export function FocusActions(
    { controls, actions }: { controls: Actions; actions: ReturnType<typeof useCreationActions>; }
) {
    const { props, session, occupied, canAdjust, mode, watch } = controls;
    const { input, hud } = session;
    const { world } = props.demo ?? props.studio.snapshot();
    const { focus, items, select, available, editable, parked, quick, shape, edit } = actions;
    function resolvePlay(item: WorldObject): CreationContext['play'] {
        if (!available || !props.studio.canPlayResident(item)) {
            return;
        }
        const { actor, label } = props.studio.resolveResidentPlay(item);
        if (actor === 'Explorer' && item.id === hud.focus) {
            return 'nearby';
        }
        return {
            label,
            start() {
                if (props.studio.playResident(item)) {
                    session.restart();
                }
            }
        };
    }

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
                    shape: quick ? () => shape(focus) : undefined,
                    selection: items.length
                        ? { items, choose: (item) => select([item]), close: () => select([]) }
                        : undefined,
                    place: editable ? (kind) => edit(focus.id, kind) : undefined,
                    powers: editable ? () => edit(focus.id, 'powers') : undefined,
                    parked,
                    play: resolvePlay(focus),
                    edit: () => edit(focus.id)
                }
                : undefined}
        />
    );
}
