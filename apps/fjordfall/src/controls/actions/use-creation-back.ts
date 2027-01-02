import { useEffect, useState } from 'react';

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
    const { mode, pending, world, editing, draft } = studio.snapshot();
    const [path, visit] = useState({ world: world.id, stages: [mode] });
    const { stages } = path;
    if (!studio.room && (path.world !== world.id || stages.at(-1) !== mode)) {
        if (path.world !== world.id || mode === 'Draw') {
            visit({ world: world.id, stages: [mode] });
        }
        else if (stages.at(-2) === mode) {
            visit({ world: world.id, stages: stages.slice(0, -1) });
        }
        else {
            visit({ world: world.id, stages: [...stages, mode] });
        }
    }
    // Committing consumes the draft. Going back must not create another one.
    const previous = stages.at(-2);
    const fallback = mode === 'Build' && draft ? 'Create' : 'Draw';
    const destination = (!draft && previous === 'Create' ? stages.at(-3) : previous) ?? fallback;
    const toDraft = mode === 'Build' && !editing && !pending && destination === 'Create';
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
        studio.mode(destination);
        // A resumed Build has no earlier visit. Returning to its draft consumes Build.
        if (!previous && destination === 'Create' && studio.snapshot().mode === 'Create') {
            visit({ world: world.id, stages: ['Create'] });
        }
    }
    useEffect(() => {
        if (studio.room) {
            return;
        }
        return listenForBack({ studio, active, back, home });
    }, [studio, world.id, mode, active, pending, editing, home, destination, previous]);
    return { back, toDraft };
}

function dismissTools() {
    const control = document.querySelector<HTMLElement>(
        '.spatial-drawing [data-creation-back]'
    ) ?? document.querySelector<HTMLElement>(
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
    function editorStep() {
        if (!active) {
            return dismissTools();
        }
        back();
        return true;
    }
    const stop = listenForWorkspaceBack(studio, home, editorStep);
    function escape(event: KeyboardEvent) {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) {
            return;
        }
        if (editorStep()) {
            event.preventDefault();
        }
    }
    window.addEventListener('keydown', escape);
    return () => {
        stop();
        window.removeEventListener('keydown', escape);
    };
}
