import { useEffect, useRef } from 'react';

import { GRID_SIZE } from '../extrusion.ts';
import { BoardGesture, type BoardProps } from './board-gesture.ts';
import type { DrawingView } from './board-view.ts';

export function DrawingBoard({ studio, tool, guide, layer, options, feed }: BoardProps) {
    const board = useRef<HTMLCanvasElement>(null);
    const view = useRef<DrawingView>({ x: 0, y: 0, zoom: 1, cursor: GRID_SIZE / 2 * (GRID_SIZE + 1) });
    const { selected, world, ink } = studio.snapshot();
    useEffect(
        () => new BoardGesture(board.current!, view.current, { studio, tool, guide, layer, options, feed }).bind(),
        [
            studio,
            tool,
            selected,
            feed,
            options,
            layer,
            guide,
            world.id,
            ink,
            studio.room
        ]
    );
    const room = studio.room;
    const marking = room?.signals.marking;
    useEffect(() => {
        if (!room || !marking) {
            return;
        }
        board.current?.focus();
        return () => {
            if (room.signals.marking === marking) {
                room.signals.mark();
            }
        };
    }, [room, marking]);
    return (
        <canvas
            ref={board}
            className="drawing-board"
            aria-label="Drawing canvas"
            aria-describedby={room ? undefined : 'paper-keys'}
            tabIndex={room && !marking ? -1 : 0}
            onKeyDown={(event) => {
                if (!room || !marking) {
                    return;
                }
                if (event.key === 'Escape') {
                    room.signals.mark();
                }
                else if (event.key === 'Enter') {
                    room.signals.send(room.round, marking, room.signals.markerCell);
                }
                else if (event.key.startsWith('Arrow')) {
                    room.signals.moveMarker(event.key);
                }
                else {
                    return;
                }
                event.preventDefault();
            }}
        />
    );
}
