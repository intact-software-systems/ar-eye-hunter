import { GRID_SIZE, type Sketch } from '../drawing/extrusion.ts';
export function DrawingPixels({ drawing }: { drawing: Sketch; }) {
    return (
        <g>
            {drawing.grid.map((ink, i) =>
                ink
                    ? (
                        <rect
                            key={i}
                            x={i % GRID_SIZE}
                            y={Math.floor(i / GRID_SIZE)}
                            width={1}
                            height={1}
                            fill={drawing.palette[ink - 1].colour}
                        />
                    )
                    : null
            )}
        </g>
    );
}
