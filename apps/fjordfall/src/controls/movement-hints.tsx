import { useState } from 'react';
import type { PlayerInput } from './player-input.ts';
import './movement-hints.css';

function directions(view: PlayerInput['view'], driving: boolean, flying: boolean) {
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
    if (flying) {
        return {
            keyboard: 'W/S fly · A/D steer · R ascend · Q descend',
            touch: 'Hold Forward to fly. Steer with the stick. Hold Ascend or Descend to change height.'
        };
    }
    if (driving) {
        return {
            keyboard: 'W/S drive · A/D steer · E exit',
            touch: 'Hold Gas or Brake and steer with the stick. Tap Exit to get out.'
        };
    }
    return {
        keyboard: 'WASD move · Drag to look · Double-click to lock · Esc release',
        touch: 'Move with the stick. Drag to look. Tap Camera to change view.'
    };
}
export function useMovementHints(view: PlayerInput['view'], driving: boolean, flying: boolean) {
    const [visible, show] = useState(() => !window.matchMedia('(pointer: coarse), (max-width: 900px)').matches);
    if (!visible) {
        return <button className="show-controls" aria-label="Show controls" onClick={() => show(true)}>?</button>;
    }
    const hint = directions(view, driving, flying);
    return (
        <div role="note" aria-label="Movement controls" className="key-hint">
            <span className="keyboard-directions">{hint.keyboard}</span>
            <span className="stick-directions">{hint.touch}</span>
            <button aria-label="Hide controls" onClick={() => show(false)}>×</button>
        </div>
    );
}
