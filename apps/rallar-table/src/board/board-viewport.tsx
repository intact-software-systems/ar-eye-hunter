import { useRef, type PointerEvent, type ReactNode } from 'react';

interface Pan {
    readonly x: number;
    readonly y: number;
    readonly left: number;
    readonly top: number;
    moved: boolean;
}

interface ViewportProps {
    readonly className: string;
    readonly children: ReactNode;
}

export function BoardViewport({ className, children }: ViewportProps) {
    const pan = useRef<Pan>(undefined);
    return (
        <div
            className={className}
            onPointerDown={(event) => {
                const viewport = event.currentTarget;
                pan.current = {
                    x: event.clientX,
                    y: event.clientY,
                    left: viewport.scrollLeft,
                    top: viewport.scrollTop,
                    moved: false
                };
            }}
            onPointerMove={(event) => panBoard(event, pan.current)}
            onPointerCancel={() => {
                pan.current = undefined;
            }}
            onPointerUp={(event) => panBoard(event, pan.current)}
            onClickCapture={(event) => {
                if (event.detail && pan.current?.moved) {
                    event.stopPropagation();
                }
            }}
        >
            {children}
        </div>
    );
}

function panBoard(event: PointerEvent<HTMLDivElement>, pan: Pan | undefined) {
    if (!pan || (!event.buttons && event.type === 'pointermove')) {
        return;
    }
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (Math.hypot(dx, dy) > 6) {
        pan.moved = true;
    }
    if (pan.moved && event.pointerType === 'mouse') {
        if (event.type === 'pointermove') {
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        const viewport = event.currentTarget;
        viewport.scrollLeft = pan.left - dx;
        viewport.scrollTop = pan.top - dy;
    }
}
