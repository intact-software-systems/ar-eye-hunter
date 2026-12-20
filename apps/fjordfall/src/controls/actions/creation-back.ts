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
        if (dismissTools()) {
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

function dismissTools() {
    const control = document.querySelector<HTMLElement>(
        ':is(.placement-tools,.workshop-tools:not([hidden])) .advanced-tools[open] > summary'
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
        else if (!active && dismissTools()) {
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
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) {
            return;
        }
        if (active || dismissTools()) {
            event.preventDefault();
            if (active) {
                back();
            }
        }
    }
    window.addEventListener('popstate', previous);
    window.addEventListener('keydown', escape);
    return () => {
        window.removeEventListener('popstate', previous);
        window.removeEventListener('keydown', escape);
    };
}
