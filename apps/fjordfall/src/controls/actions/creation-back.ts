import { useEffect, useRef } from 'react';
import type { Studio } from '../../world/studio.ts';

// Remember visits, never copies of the world. WorkspaceTabs owns the drafts and previews.
export function useCreationBack(studio: Studio, home: () => void) {
    const { mode, pending, draft, world, editing } = studio.snapshot();
    const path = useRef({ world: world.id, stages: [mode] });
    const active = mode !== 'Draw';
    function back() {
        const current = studio.snapshot();
        if (current.busy || studio.savingPlacement || studio.room) {
            return;
        }
        if (current.pending && dismissPlacementTools()) {
            return;
        }
        if (current.pending && (current.editing || current.pending.id !== current.draft?.id)) {
            studio.cancelPlacement();
            return;
        }
        const stages = path.current.stages;
        const previous = stages.at(-2);
        if (previous) {
            stages.pop();
        }
        if (previous || current.mode !== 'Draw') {
            studio.mode(previous ?? (current.mode === 'Build' && draft ? 'Create' : 'Draw'));
        }
        else {
            home();
        }
    }
    useEffect(() => {
        if (studio.room) {
            return;
        }
        if (path.current.world !== world.id) {
            path.current = { world: world.id, stages: [mode] };
        }
        const stages = path.current.stages;
        if (stages.at(-1) !== mode) {
            if (mode === 'Draw') {
                path.current.stages = [mode];
            }
            else if (stages.at(-2) === mode) {
                stages.pop();
            }
            else {
                stages.push(mode);
            }
        }
        return listenForBack({ studio, active, back, home });
    }, [studio, world.id, mode, active, pending, editing, home]);
    return back;
}

function dismissPlacementTools() {
    const tools = document.querySelector('.placement-tools');
    const control = tools?.querySelector<HTMLElement>('.advanced-tools[open] > summary') ??
        tools?.closest('.inspector')?.querySelector<HTMLButtonElement>('.sheet > button[aria-expanded=true]');
    if (!control) {
        return false;
    }
    control.click();
    control.focus();
    return true;
}

interface BackNavigation {
    readonly studio: Studio;
    readonly active: boolean;
    readonly back: () => void;
    readonly home: () => void;
}

function listenForBack({ studio, active, back, home }: BackNavigation) {
    function arm() {
        if (!history.state?.creation) {
            history.pushState({ creation: true }, '');
        }
    }
    arm();
    function previous() {
        if (studio.savingPlacement) {
            arm();
            return;
        }
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]:focus-within') ??
            document.querySelector<HTMLDialogElement>('dialog[open]');
        if (dialog) {
            const exit = dialog.querySelector<HTMLButtonElement>('[data-creation-back]');
            if (exit) {
                exit.click();
            }
            else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) {
                dialog.close();
            }
            arm();
        }
        else if (active) {
            back();
            arm();
        }
        else {
            home();
        }
    }
    function escape(event: KeyboardEvent) {
        if (!active || event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) {
            return;
        }
        event.preventDefault();
        back();
    }
    window.addEventListener('popstate', previous);
    window.addEventListener('keydown', escape);
    return () => {
        window.removeEventListener('popstate', previous);
        window.removeEventListener('keydown', escape);
    };
}
