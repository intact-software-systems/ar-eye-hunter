import {
    useLayoutEffect,
    useRef,
    type RefObject,
    type SyntheticEvent
} from 'react';

// The editor and Home panels share one Back step, including when a panel opens the editor.
export function armBack() {
    if (!history.state?.creation) {
        history.pushState({ creation: true }, '');
    }
}

export function dismissDialog(dialog: HTMLDialogElement) {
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
