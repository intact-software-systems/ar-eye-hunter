import type { Seat } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import type { Stack } from './backgammon-scene.ts';
import { colours } from './backgammon.ts';
import { bar, type Position } from './legal-turns.ts';

interface SurfaceProps {
    readonly preview: Position;
    readonly from: number | undefined;
    readonly available: ReadonlySet<number>;
    readonly seat: Seat;
    readonly orientation: Seat;
    readonly select: (index: number) => void;
}

export function BackgammonSurface({ preview, from, available, seat, orientation, select }: SurfaceProps) {
    const stacks = toStacks(preview, orientation);
    const { canvas, visible } = useBoardScene(stacks, loadScene);
    return (
        <div className="gammon-frame">
            <div className="gammon-board">
                <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                {stacks.map(({ index, owner, count, column, bottom }) => {
                    const isBar = index === bar;
                    const own = !isBar || owner === seat;
                    const chosen = own && index === from;
                    const hint = own && available.has(index);
                    const label = isBar
                        ? colours[owner] + ' bar, ' + count
                        : 'Point ' + (index + 1) + ', ' + (count ? count + ' ' + colours[owner] : 'empty');
                    return (
                        <button
                            key={isBar ? 'bar' + owner : index}
                            type="button"
                            style={{ gridColumn: column + 1, gridRow: bottom ? 2 : 1 }}
                            data-bottom={bottom}
                            className={isBar ? 'bar' : index % 2 ? 'dark' : 'light'}
                            aria-label={label + (hint ? ' available' : '')}
                            aria-pressed={chosen}
                            disabled={!hint && !chosen}
                            onClick={() => select(index)}
                        >
                            {!visible &&
                                Array.from(
                                    { length: Math.min(count, 5) },
                                    (_, i) => <i key={i} className={'colour' + owner} />
                                )}
                            {count > 5 && <b>{count}</b>}
                            <span>{isBar ? 'Bar' : index + 1}</span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function toStacks(position: Position, orientation: Seat): Stack[] {
    const stacks = position.points.map((value, index): Stack => {
        const point = orientation === 0 ? index : 23 - index;
        const bottom = point < 12;
        const column = bottom ? 11 - point : point - 12;
        return {
            index,
            bottom,
            column: column < 6 ? column : column + 1,
            owner: value < 0 ? 1 : 0,
            count: Math.abs(value)
        };
    });
    for (const owner of [0, 1] as const) {
        stacks.push({ index: bar, bottom: owner === orientation, column: 6, owner, count: position.bar[owner] });
    }
    return stacks;
}

async function loadScene() {
    const { BackgammonScene } = await import('./backgammon-scene.ts');
    return (canvas: HTMLCanvasElement) => new BackgammonScene(canvas);
}
