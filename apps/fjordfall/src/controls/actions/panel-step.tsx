import {
    useLayoutEffect,
    useRef,
    useState,
    type MouseEvent,
    type ReactNode
} from 'react';
import { createPortal } from 'react-dom';

export interface PanelOrigin {
    readonly launcher: HTMLButtonElement;
    readonly panel: HTMLDialogElement | null;
    readonly scrollTop: number;
}

interface PanelStepProps {
    readonly origin: PanelOrigin;
    readonly label: string;
    readonly className: string;
    readonly pending?: boolean;
    readonly close: () => void;
    readonly children: ReactNode;
}

export function usePanelStep() {
    const [origin, setOrigin] = useState<PanelOrigin>();
    const previous = useRef<PanelOrigin>(undefined);
    useLayoutEffect(() => {
        const target = previous.current;
        previous.current = origin;
        if (!origin && target) {
            if (target.panel) {
                target.panel.scrollTop = target.scrollTop;
            }
            target.launcher.focus({ preventScroll: true });
        }
    }, [origin]);

    function open({ currentTarget: launcher }: MouseEvent<HTMLButtonElement>) {
        launcher.focus({ preventScroll: true });
        const dialog = launcher.closest('dialog');
        const panel = dialog?.hasAttribute('data-steps') ? dialog : null;
        setOrigin({ launcher, panel, scrollTop: panel?.scrollTop ?? 0 });
    }
    return { origin, open, close: () => setOrigin(undefined) };
}

export function PanelStep({ origin, label, className, pending, close, children }: PanelStepProps) {
    const standalone = useRef<HTMLDialogElement>(null);
    const { panel } = origin;
    useLayoutEffect(() => {
        if (!panel) {
            const dialog = standalone.current;
            dialog?.showModal();
            return () => dialog?.close();
        }
        const root = panel.querySelector(':scope > [data-panel-root]');
        const parentLabel = panel.ariaLabel;
        if (!(root instanceof HTMLElement)) {
            throw new Error('A panel step needs a mounted parent view.');
        }
        root.style.display = 'none';
        panel.classList.add(className);
        panel.ariaLabel = label;
        panel.scrollTop = 0;
        panel.querySelector<HTMLButtonElement>(
            ':scope > :not([data-panel-root]) button:enabled, :scope > button:enabled'
        )?.focus();
        return () => {
            panel.ariaLabel = parentLabel;
            panel.classList.remove(className);
            root.style.display = 'contents';
        };
    }, [panel, label, className]);

    useLayoutEffect(() => {
        const dialog = panel ?? standalone.current;
        function cancel(event: Event) {
            event.preventDefault();
            if (!pending) {
                close();
            }
        }
        dialog?.addEventListener('cancel', cancel);
        return () => dialog?.removeEventListener('cancel', cancel);
    }, [panel, pending, close]);

    return panel
        ? createPortal(children, panel)
        : <dialog ref={standalone} aria-label={label} className={className}>{children}</dialog>;
}
