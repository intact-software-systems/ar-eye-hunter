import { useMemo, useState } from 'react';

import {
    projectBlocks,
    resolveDrawingSide,
    sides,
    type BlockProjection
} from '../layers/projection/block-projections.ts';
import { ProjectionCanvas } from '../layers/projection/projection-canvas.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { isExposedFace } from './block-mount.ts';

interface MountPickerProps {
    readonly kind: 'Face' | 'Fin';
    readonly item: WorldObject;
    readonly face?: number;
    readonly select: (face: number) => void;
}

const projectionStyle = {
    position: 'relative',
    height: 'clamp(112px, 23dvh, 210px)',
    background: '#243d53',
    borderRadius: 10,
    cursor: 'crosshair'
} as const;

export function MountPicker({ kind, item, face, select }: MountPickerProps) {
    const views = useMemo(() => projectBlocks(item), [item]);
    const [angle, choose] = useState<string>(kind === 'Fin' ? 'Edges' : resolveDrawingSide(item.forward));
    const [issue, notify] = useState('');
    const edges = angle === 'Edges';
    const view = edges ? views[resolveDrawingSide(item.forward)] : views[sides.find((side) => side === angle)!];
    const side = face === undefined ? undefined : sides.find((name) => views[name].face === face % 6);
    const edge = edges && face !== undefined && face % 6 < 2;
    const point = face !== undefined && (edge || side === angle) ? view.blocks.indexOf(Math.floor(face / 6)) : -1;
    const label = edge ? (face % 6 === 0 ? 'Left edge' : 'Right edge') : side + ' face';
    function pick(points: number[]) {
        const address = resolveMountPosition(view, points[points.length - 1], edges);
        if (address === undefined) {
            notify('Try a visible block with a free side.');
            return;
        }
        notify('');
        select(address);
    }
    return (
        <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
            <label>
                Pick a spot
                <select
                    value={angle}
                    onChange={(event) => {
                        choose(event.target.value);
                        notify('');
                    }}
                >
                    {kind === 'Fin' && <option value="Edges">Drawing edges</option>}
                    {sides.map((side) => <option key={side}>{side}</option>)}
                </select>
            </label>
            <small>
                {edges ? 'Tap the left or right edge.' : 'Tap a block on this side.'} Or use arrows and Enter.
            </small>
            <div style={projectionStyle}>
                <ProjectionCanvas
                    key={angle}
                    side={kind + ' position'}
                    view={view}
                    palette={item.sketch.palette}
                    apply={pick}
                />
                {point >= 0 && <MountMarker view={view} point={point} />}
            </div>
            <small role="status">
                {issue || (face === undefined
                    ? 'Choose where the ' + kind.toLowerCase() + ' goes.'
                    : describeMount(label, view, point))}
            </small>
        </div>
    );
}

function resolveMountPosition(view: BlockProjection, point: number, edges: boolean) {
    const { blocks, width, volume } = view;
    let face = view.face;
    if (edges) {
        const start = point - point % width;
        const row = blocks.slice(start, start + width);
        const left = row.findIndex((block) => block >= 0);
        const right = row.findLastIndex((block) => block >= 0);
        if (left < 0) {
            return;
        }
        face = point % width <= (left + right) / 2 ? 0 : 1;
        point = start + (face === 0 ? left : right);
    }
    const block = blocks[point];
    if (isExposedFace(block * 6 + face, volume.cells)) {
        return block * 6 + face;
    }
}

function describeMount(side: string, view: BlockProjection, point: number) {
    if (point < 0) {
        return side + ' · Turn the view to see it.';
    }
    return side + ' · Column ' + (point % view.width + 1) + ', row ' + (Math.floor(point / view.width) + 1);
}

function MountMarker({ view, point }: { readonly view: BlockProjection; readonly point: number; }) {
    const radius = Math.max(.35, Math.max(view.width, view.height) * .028);
    return (
        <svg
            aria-hidden="true"
            viewBox={`-1 -1 ${view.width + 2} ${view.height + 2}`}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
        >
            <circle
                cx={point % view.width + .5}
                cy={Math.floor(point / view.width) + .5}
                r={radius}
                stroke="#081a27"
                strokeWidth={radius * .32}
                fill="#60edc3"
            />
            <circle
                cx={point % view.width + .5}
                cy={Math.floor(point / view.width) + .5}
                r={radius * .36}
                fill="#081a27"
            />
        </svg>
    );
}
