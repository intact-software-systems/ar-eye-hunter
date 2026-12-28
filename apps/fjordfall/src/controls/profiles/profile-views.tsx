import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { AREA } from '../../drawing/extrusion.ts';
import type { ProfileComputed, ProfileGuide } from '../../drawing/sculpt/profile.ts';
import { projectBlocks, resolveDrawingSide } from '../../layers/projection/block-projections.ts';
import { paintProjection, ProjectionCanvas } from '../../layers/projection/projection-canvas.tsx';
import { ModelPreview } from '../tricks/trick-stage.tsx';

interface ProfileProps {
    readonly guide: ProfileGuide;
    readonly mask: readonly number[];
    readonly result: ProfileComputed;
    readonly stroke: (points: number[]) => void;
    readonly level: number;
    readonly widthBrush: boolean;
    readonly yaw: number;
}

function stencil({ guide, mask, result }: ProfileProps) {
    const { width, height } = guide;
    const conflicts = new Set(mask.some(Boolean) ? result.conflicts : []);
    const blocks = guide.blocks.map((block, i) => mask[i] ? Math.max(0, block) : block);
    const inks = guide.mask.map((_, i) => conflicts.has(i) ? 3 : mask[i] ? 2 : 1);
    return { width, height, blocks, inks };
}

export function ProfileViews(props: ProfileProps) {
    const { guide, mask, result, stroke, level, yaw } = props;
    const top = guide.side === 'Top';
    const label = top ? 'Top' : 'Front';
    const view = stencil(props);
    const palette = ['#516980', '#69ebcd', '#ff5068'].map((colour) => ({ ...guide.item.sketch.palette[0], colour }));
    return (
        <div className="profile-views" data-view={label}>
            <div className="profile-board" data-width={props.widthBrush}>
                <strong>{top ? 'Top · drawing faces ↓' : 'Front'}</strong>
                <ProjectionCanvas key={guide.side} trace side={label} view={view} palette={palette} apply={stroke} />
            </div>
            <div className="profile-side">
                <strong>
                    {top
                        ? (result.narrowed?.size ? 'Gold · thinner' : 'Side')
                        : guide.side === 'Left'
                        ? '← Side'
                        : 'Side →'}
                </strong>
                <OriginalView
                    item={guide.item}
                    narrowed={top ? result.narrowed : undefined}
                    lost={mask.some(Boolean) ? result.lost : []}
                />
            </div>
            <div className="profile-model">
                <ModelPreview
                    drawing={result.item}
                    label="Combined preview"
                    level={level}
                    light="Day"
                    paused
                    yaw={yaw}
                />
            </div>
        </div>
    );
}

function OriginalView(
    { item, lost, narrowed }: { narrowed?: ReadonlySet<number>; item: ProfileGuide['item']; lost: readonly number[]; }
) {
    const ref = useRef<HTMLCanvasElement>(null);
    const view = useMemo(() => projectBlocks(item)[resolveDrawingSide(item.forward)], [item]);
    useLayoutEffect(() => {
        const canvas = ref.current!;
        const missing = new Set(lost);
        function draw() {
            const { pen, step } = paintProjection(canvas, { view, palette: item.sketch.palette, cursor: -1 }, []);
            view.blocks.forEach((block, i) => {
                const removed = missing.has(block % AREA);
                if (removed || narrowed?.has(block % AREA)) {
                    pen.fillStyle = removed ? '#ff5068' : '#ffd04d9e';
                    pen.fillRect(i % view.width * step, Math.floor(i / view.width) * step, step, step);
                }
            });
        }
        const observer = new ResizeObserver(draw);
        observer.observe(canvas);
        draw();
        return () => observer.disconnect();
    }, [item, view, lost, narrowed]);
    return <canvas ref={ref} role="img" aria-label="Original side" />;
}

export function PlaneSize() {
    const [large, expand] = useState(false);
    return (
        <button className="plane-size" data-large={large} onClick={() => expand(!large)}>
            {large ? 'Show preview' : 'Enlarge plane'}
        </button>
    );
}
