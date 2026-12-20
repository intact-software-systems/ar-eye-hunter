import { useEffect, useState } from 'react';

import { activeGait } from '../../abilities/travel/travel-design.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Display } from '../use-play-session.ts';
import type { PlayerInput } from './player-input.ts';
import './movement-hints.css';

interface Directions {
    readonly keyboard: string;
    readonly touch: string;
}

export function useMovementHints(
    view: PlayerInput['view'],
    display: Display,
    item: WorldObject | undefined
) {
    const [compact] = useState(() => window.matchMedia('(pointer: coarse), (max-width: 900px)'));
    const [expandedByDefault, setExpandedByDefault] = useState(!compact.matches);
    const [choice, setChoice] = useState<boolean>();
    useEffect(() => {
        const updateDefault = () => setExpandedByDefault(!compact.matches);
        compact.addEventListener('change', updateDefault);
        updateDefault();
        return () => compact.removeEventListener('change', updateDefault);
    }, [compact]);

    const visible = choice ?? expandedByDefault;
    return (
        <div
            role={visible ? 'note' : undefined}
            aria-label={visible ? 'Movement controls' : undefined}
            className={visible ? 'key-hint' : 'show-controls'}
        >
            {visible && toMovementDirections(view, display, item)}
            <button aria-label={visible ? 'Hide controls' : 'Show controls'} onClick={() => setChoice(!visible)}>
                {visible ? '×' : 'Tips'}
            </button>
        </div>
    );
}

function toMovementDirections(
    view: PlayerInput['view'],
    { driving, controller }: Display,
    item: WorldObject | undefined
) {
    if (controller) {
        return <span>{toControllerHint(view, driving, !!item?.abilities?.enabled.includes('Fly'))}</span>;
    }
    const hint = toDirections(view, driving, item);
    return (
        <>
            <span className="keyboard-directions">{hint.keyboard}</span>
            <span className="stick-directions">{hint.touch}</span>
        </>
    );
}

function toDirections(view: PlayerInput['view'], driving: boolean, item: WorldObject | undefined): Directions {
    if (view === 'Fly') {
        return {
            keyboard: 'WASD fly · Drag to look · R ascend · Q descend or dive',
            touch: 'Fly with the stick. Drag to look. Hold Up to ascend or Down to dive.'
        };
    }
    if (view?.mode === 'Become') {
        return {
            keyboard: 'W/S swim · A/D turn · Q dive · R rise',
            touch: 'Swim and turn with the stick. Hold Dive or Rise to change depth.'
        };
    }
    const vehicle = item?.abilities;
    const gait = item && activeGait(item)?.toLowerCase();
    if (vehicle?.enabled.includes('Fly')) {
        const motion = vehicle.enabled.includes('Drive') ? gait ?? 'drive' : 'fly';
        return {
            keyboard: `W/S ${motion} · A/D steer · R ascend · Q descend`,
            touch: `Push the stick up to ${motion} and sideways to steer. Hold Up to ascend or Down to descend.`
        };
    }
    if (driving && gait) {
        return {
            keyboard: 'W/S ' + gait + ' · A/D steer · E exit',
            touch: 'Push the stick up to ' + gait + ' and sideways to steer. Tap Exit to get out.'
        };
    }
    if (driving) {
        return {
            keyboard: 'W/S drive · A/D steer · E exit',
            touch: 'Push the stick up to drive and sideways to steer. Brake to reverse. Tap Exit to get out.'
        };
    }
    return {
        keyboard: 'WASD move · Drag to look · Double-click to lock · Esc release',
        touch: 'Move with the stick. Drag to look. Tap Camera to change view.'
    };
}

function toControllerHint(view: PlayerInput['view'], driving: boolean, flying: boolean) {
    if (view === 'Fly') {
        return 'Left stick move · Right stick look · RB rise · LB dive';
    }
    if (view?.mode === 'Become') {
        return 'Left stick swim and turn · RB rise · LB dive';
    }
    if (driving) {
        return 'Left stick steer · RT forward · LT brake · A exit · X honk · B lights · Y camera' +
            (flying ? ' · RB rise · LB descend' : '');
    }
    return 'Left stick move · Right stick look · A interact · Y camera';
}
