import { useEffect, useRef } from 'react';

import type { Studio } from '../../world/studio.ts';
import { listenForWorkspaceBack } from './dialog-back.ts';

interface BackNavigation {
    readonly studio: Studio;
    readonly active: boolean;
    readonly back: () => void;
    readonly home: () => void;
}

// Remember visits, never copies of the world. WorkspaceTabs owns the drafts and previews.
export function useCreationBack(studio: Studio, home: () => void) {
    const { mode, pending, world, editing } = studio.snapshot();
    const path = useRef({ world: world.id, stages: [mode] });
    const active = mode !== 'Draw';
    function back() {
        const current = studio.snapshot();
        if (current.busy || studio.savingPlacement || studio.room) {
            return;
        }
        if (dismissTools()) {
            return;
        }
        if (current.pending && (current.editing || current.pending.id !== current.draft?.id)) {
            studio.cancelPlacement();
            return;
        }
        if (current.arrivalReturn && current.editing === current.arrivalReturn) {
            if (current.draft === current.editing && !studio.canUndo && !studio.canRedo) {
                studio.cancelEdit();
            }
            else {
                studio.mode('Build');
            }
            return;
        }
        if (current.mode === 'Draw') {
            home();
            return;
        }
        // A resumed placement has no earlier visit. Leave it behind before opening the fallback.
        const stages = path.current.stages;
        stages.pop();
        // Committing consumes the draft. Going back must not create another one.
        if (!current.draft && stages.at(-1) === 'Create') {
            stages.pop();
        }
        const fallback = current.mode === 'Build' && current.draft ? 'Create' : 'Draw';
        studio.mode(stages.at(-1) ?? fallback);
    }
    useEffect(() => {
        if (studio.room) {
            return;
        }
        const stages = path.current.stages;
        if (path.current.world !== world.id || mode === 'Draw') {
            path.current = { world: world.id, stages: [mode] };
        }
        else if (stages.at(-2) === mode) {
            stages.pop();
        }
        else if (stages.at(-1) !== mode) {
            stages.push(mode);
        }
        return listenForBack({ studio, active, back, home });
    }, [studio, world.id, mode, active, pending, editing, home]);
    return back;
}

function dismissTools() {
    const control = document.querySelector<HTMLElement>(
        '.inspector .power-change [data-creation-back]'
    ) ?? document.querySelector<HTMLElement>(
        '.inspector .placement-back'
    ) ?? document.querySelector<HTMLElement>(
        '.inspector .advanced-tools[open] > summary'
    ) ?? document.querySelector<HTMLButtonElement>(
        '.inspector:has(.placement-tools) .sheet > button[aria-expanded=true],.fold-tools[aria-expanded=true]'
    );
    if (control) {
        control.click();
        control.focus();
        return true;
    }
    const hide = document.querySelector<HTMLButtonElement>(
        '.workshop-strip > button[aria-expanded=true]:not([aria-pressed])'
    );
    hide?.click();
    return !!hide;
}

function listenForBack({ studio, active, back, home }: BackNavigation) {
    const stop = listenForWorkspaceBack(studio, home, () => {
        if (!active) {
            return dismissTools();
        }
        back();
        return true;
    });
    function escape(event: KeyboardEvent) {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) {
            return;
        }
        if (!active && !dismissTools()) {
            return;
        }
        event.preventDefault();
        if (active) {
            back();
        }
    }
    window.addEventListener('keydown', escape);
    return () => {
        stop();
        window.removeEventListener('keydown', escape);
    };
}
