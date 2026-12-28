import { Move } from 'lucide-react';
import { useRef } from 'react';

export type DockSide = 'top' | 'right' | 'bottom' | 'left';

const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;

interface MoveProps {
    readonly side?: DockSide;
    readonly move: (side: DockSide) => void;
}

export function MovePreview({ side, move }: MoveProps) {
    const start = useRef<{ id: number; x: number; y: number; } | undefined>(undefined);
    const dragged = useRef(false);
    return (
        <button
            aria-label="Move preview"
            title="Tap to switch sides. Drag or use arrow keys to pick a side."
            onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) {
                    return;
                }
                dragged.current = false;
                start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerUp={(event) => {
                const from = start.current;
                if (from?.id !== event.pointerId) {
                    return;
                }
                const dx = event.clientX - from.x;
                const dy = event.clientY - from.y;
                if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) {
                    return;
                }
                dragged.current = true;
                move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top'));
            }}
            onLostPointerCapture={() => {
                start.current = undefined;
            }}
            onClick={(event) => {
                if (!event.detail || !dragged.current) {
                    const current = side ?? (matchMedia('(orientation: portrait)').matches ? 'bottom' : 'right');
                    move(opposite[current]);
                }
            }}
            onKeyDown={(event) => {
                const sides = { ArrowUp: 'top', ArrowDown: 'bottom', ArrowRight: 'right', ArrowLeft: 'left' } as const;
                const arrow = Object.entries(sides).find(([key]) => key === event.key);
                if (arrow) {
                    event.preventDefault();
                    move(arrow[1]);
                }
            }}
        >
            <Move />
        </button>
    );
}
