import {
    useLayoutEffect,
    useRef,
    type RefObject,
    type SyntheticEvent
} from 'react';

import type { Studio } from '../../world/studio.ts';

// Home panels, Play and the editor share one Back step across transitions.
function armBack(url = location.href) {
    if (!history.state?.creation) {
        history.pushState({ creation: true }, '', url);
    }
}

export function listenForWorkspaceBack(studio: Studio, home: () => void, editorStep?: () => boolean) {
    const url = location.href;
    armBack(url);
    function previous() {
        if (studio.savingPlacement) {
            armBack(url);
            return;
        }
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]:focus-within') ??
            document.querySelector<HTMLDialogElement>('dialog[open]');
        if (dialog) {
            dismissDialog(dialog);
        }
        else if (studio.snapshot().testing) {
            studio.finishTest(false);
        }
        else if (!editorStep?.()) {
            home();
            return;
        }
        armBack(url);
    }
    window.addEventListener('popstate', previous);
    return () => window.removeEventListener('popstate', previous);
}

function dismissDialog(dialog: HTMLDialogElement) {
    const exit = dialog.querySelector<HTMLButtonElement>('[data-creation-back]');
    if (exit) {
        exit.click();
    }
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) {
        dialog.close();
    }
}

export function useHomePanelBack(dialog: RefObject<HTMLDialogElement | null>, label: string) {
    const closing = useRef(false);
    const launcher = useRef<HTMLElement>(null);
    // Consume the Back entry before returning focus. A new panel can open before a close event arrives.
    function close() {
        if (closing.current || !dialog.current?.open) {
            return;
        }
        if (!history.state?.creation) {
            dialog.current.close();
            return;
        }
        closing.current = true;
        history.back();
    }
    function cancel(event: SyntheticEvent<HTMLDialogElement>) {
        const root = event.target === event.currentTarget && event.currentTarget.ariaLabel === label;
        if (root && history.state?.creation) {
            event.preventDefault();
            close();
        }
    }
    useLayoutEffect(() => {
        const panel = dialog.current!;
        // A trial temporarily hides Home. Re-establish the native return target before showModal runs again.
        if (launcher.current) {
            launcher.current.focus({ preventScroll: true });
        }
        else if (document.activeElement instanceof HTMLElement) {
            launcher.current = document.activeElement;
        }
        armBack();
        function previous() {
            if (closing.current) {
                panel.close();
                return;
            }
            dismissDialog(panel.querySelector<HTMLDialogElement>('dialog[open]') ?? panel);
            // A nested gallery, a panel step or a pending action can leave the panel open.
            if (panel.open) {
                armBack();
            }
        }
        window.addEventListener('popstate', previous);
        return () => window.removeEventListener('popstate', previous);
    }, [dialog]);
    return { close, cancel };
}
