import { ChevronDown, ChevronUp } from 'lucide-react';
import {
    useRef,
    useState,
    type MouseEvent,
    type PointerEvent,
    type ReactNode
} from 'react';

interface ToolTray {
    readonly open: boolean;
    readonly expanded: boolean;
    readonly show: (open: boolean) => void;
    readonly expand: (expanded: boolean) => void;
}

interface ToolTrayHeaderProps {
    readonly tray: ToolTray;
    readonly closedLabel?: string | false;
    readonly children?: ReactNode;
}

export function useToolTray(initiallyOpen: boolean, initiallyExpanded = false): ToolTray {
    const [open, show] = useState(initiallyOpen);
    const [expanded, expand] = useState(initiallyExpanded);
    return { open, expanded, show, expand };
}

export function ToolTrayHeader({ tray, children, closedLabel = 'Show tools' }: ToolTrayHeaderProps) {
    const header = useRef<HTMLDivElement>(null);
    const { open, expanded, show, expand } = tray;
    const resize = expanded ? 'Shrink' : 'Expand';
    const Chevron = expanded ? ChevronDown : ChevronUp;

    const toggle = open ? 'Hide tools' : closedLabel;
    function hide() {
        show(false);
        header.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus();
    }

    const drag = useTrayDrag(tray, hide, !!children);
    return (
        <div ref={header} className={children ? 'workshop-strip' : 'sheet'} {...drag}>
            {children}
            {toggle && (
                <button
                    aria-label={toggle}
                    aria-expanded={open}
                    onClick={open ? hide : () => show(true)}
                >
                    {children && (open ? <ChevronDown /> : <ChevronUp />)}
                    {children && open ? 'Hide' : toggle}
                </button>
            )}
            {open && (
                <button aria-label={resize + ' tools'} onClick={() => expand(!expanded)}>
                    {children && <Chevron />}
                    {children ? resize : resize + ' tools'}
                </button>
            )}
        </div>
    );
}

export function observeToolTray(tray: HTMLElement) {
    const studio = tray.closest<HTMLElement>('.studio');
    const viewport = window.visualViewport;
    function revealDisclosure(event: Event) {
        const details = event.target;
        if (details instanceof HTMLDetailsElement && details.matches('.workshop-tools > details[open]')) {
            requestAnimationFrame(() => details.scrollIntoView({ block: 'start' }));
        }
    }
    function revealField() {
        const field = document.activeElement;
        if (tray.contains(field) && field?.matches('input,select,textarea')) {
            field.scrollIntoView({ block: 'nearest' });
        }
    }
    function fitKeyboard() {
        if (studio && viewport && viewport.scale === 1) {
            studio.style.height = viewport.height < innerHeight ? viewport.height + 'px' : '';
            revealField();
        }
    }
    const resize = new ResizeObserver(revealField);
    resize.observe(tray);
    tray.addEventListener('toggle', revealDisclosure, true);
    viewport?.addEventListener('resize', fitKeyboard);
    return () => {
        resize.disconnect();
        tray.removeEventListener('toggle', revealDisclosure, true);
        viewport?.removeEventListener('resize', fitKeyboard);
        studio?.style.removeProperty('height');
    };
}

function useTrayDrag(tray: ToolTray, hide: () => void, workshop: boolean) {
    const start = useRef<PointerEvent<HTMLDivElement> | undefined>(undefined);
    const dragged = useRef(false);
    function begin(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) {
            return;
        }
        dragged.current = false;
        start.current = event;
        (event.target.closest('button') ?? event.currentTarget).setPointerCapture(event.pointerId);
    }

    function finish(event: PointerEvent<HTMLDivElement>) {
        const down = start.current;
        if (!down || down.pointerId !== event.pointerId) {
            return;
        }
        start.current = undefined;
        const vertical = matchMedia('(orientation: portrait)').matches && (workshop || innerWidth <= 700);
        const distance = vertical ? down.clientY - event.clientY : down.clientX - event.clientX;
        if (Math.abs(distance) >= 24) {
            dragged.current = true;
            snapTray(tray, hide, distance);
        }
    }

    function suppressDragClick(event: MouseEvent) {
        if (dragged.current && event.detail > 0) {
            event.stopPropagation();
            event.preventDefault();
        }
    }

    return {
        onPointerDown: begin,
        onPointerUp: finish,
        onPointerCancel: () => {
            start.current = undefined;
        },
        onClickCapture: suppressDragClick
    };
}

function snapTray(tray: ToolTray, hide: () => void, distance: number) {
    if (!tray.open && distance > 0) {
        tray.expand(false);
        tray.show(true);
    }
    else if (tray.open && !tray.expanded && distance < 0) {
        hide();
    }
    else if (tray.open) {
        tray.expand(distance > 0);
    }
}
