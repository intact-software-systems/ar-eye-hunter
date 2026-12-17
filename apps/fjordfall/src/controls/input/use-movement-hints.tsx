import { useState } from 'react';
import { activeGait } from '../../abilities/travel-design.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Display } from '../use-play-session.ts';
import type { PlayerInput } from './player-input.ts';
import './movement-hints.css';

function directions(view: PlayerInput['view'], driving: boolean, item: WorldObject | undefined) {
    if (view === 'Fly') {
        return {
            keyboard: 'WASD fly · Drag to look · R ascend · Q descend or dive',
            touch: 'Fly with the stick. Drag to look. Hold Ascend to rise or Descend to dive.'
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
            touch: `Push the stick up to ${motion} and sideways to steer. Hold Ascend or Descend to change height.`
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
function controllerHint(view: PlayerInput['view'], driving: boolean, flying: boolean) {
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
export function useMovementHints(
    view: PlayerInput['view'],
    { driving, controller }: Display,
    item: WorldObject | undefined
) {
    const [visible, show] = useState(() => !window.matchMedia('(pointer: coarse), (max-width: 900px)').matches);
    if (!visible) {
        return <button className="show-controls" aria-label="Show controls" onClick={() => show(true)}>?</button>;
    }
    const hint = directions(view, driving, item);
    return (
        <div role="note" aria-label="Movement controls" className="key-hint">
            {controller ? <span>{controllerHint(view, driving, !!item?.abilities?.enabled.includes('Fly'))}</span> : (
                <>
                    <span className="keyboard-directions">{hint.keyboard}</span>
                    <span className="stick-directions">{hint.touch}</span>
                </>
            )}
            <button aria-label="Hide controls" onClick={() => show(false)}>×</button>
        </div>
    );
}
