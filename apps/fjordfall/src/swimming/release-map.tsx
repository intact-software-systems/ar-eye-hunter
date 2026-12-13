import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { terrainCell } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { releaseArea } from './release-spot.ts';

const columns = 41, rows = 31;
const centerX = 20, centerZ = 15;
const directions = [
    { code: 'ArrowLeft', x: -1, z: 0, label: 'West' },
    { code: 'ArrowUp', x: 0, z: -1, label: 'North' },
    { code: 'ArrowDown', x: 0, z: 1, label: 'South' },
    { code: 'ArrowRight', x: 1, z: 0, label: 'East' }
];

export function ReleaseMap({ world, move }: { world: FjordWorld; move: (water: GroundPoint) => void; }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const fish = world.objects.at(-1)!;
    const check = useMemo(() => releaseArea(world), [world]);
    const [notice, setNotice] = useState('');
    const [cursor, setCursor] = useState<GroundPoint>();
    useEffect(() => {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx || !world.terrain) {
            return;
        }
        setNotice('');
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < columns; col++) {
                const x = fish.x + col - centerX, z = fish.z + row - centerZ;
                const wet = terrainCell(world.terrain, { x: Math.floor(x), z: Math.floor(z), y: -1 }) === 'Water';
                ctx.fillStyle = wet ? '#18527a' : '#668550';
                ctx.fillRect(col * 8, row * 8, 8, 8);
                if (wet && check({ x, z }).water) {
                    ctx.fillStyle = '#51eaca';
                    ctx.fillRect(col * 8, row * 8, 7, 7);
                }
            }
        }
        ctx.fillStyle = '#ffbb67';
        for (const item of world.objects.slice(0, -1)) {
            ctx.fillRect((centerX + item.x - fish.x) * 8 - 2, (centerZ + item.z - fish.z) * 8 - 2, 12, 12);
        }
    }, [world, fish, check]);
    function point(event: PointerEvent<HTMLCanvasElement>) {
        const area = event.currentTarget.getBoundingClientRect();
        return {
            x: Math.floor((event.clientX - area.left) * columns / area.width) - centerX,
            z: Math.floor((event.clientY - area.top) * rows / area.height) - centerZ
        };
    }
    function place(offset: GroundPoint) {
        setCursor(undefined);
        if (Math.abs(offset.x) > centerX || Math.abs(offset.z) > centerZ) {
            return;
        }
        const result = check({ x: fish.x + offset.x, z: fish.z + offset.z });
        if (!result.water) {
            setNotice(result.issue);
            return;
        }
        setNotice('');
        if (offset.x || offset.z) {
            move(result.water);
        }
    }
    return (
        <section className="release-map">
            <span role="status">{notice || 'Tap a mint square or drag the marker. Use arrows to move one block.'}</span>
            <div className="release-chart">
                <canvas
                    ref={canvas}
                    aria-label="Release map"
                    tabIndex={0}
                    width={columns * 8}
                    height={rows * 8}
                    onKeyDown={(event) => {
                        const offset = directions.find((d) => d.code === event.key);
                        if (offset) {
                            event.preventDefault();
                            place(offset);
                        }
                    }}
                    onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0) {
                            return;
                        }
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setCursor(point(event));
                    }}
                    onPointerMove={(event) => {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                            setCursor(point(event));
                        }
                    }}
                    onPointerUp={(event) => {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                            place(point(event));
                        }
                    }}
                    onPointerCancel={() => setCursor(undefined)}
                />
                <span
                    aria-hidden
                    style={{
                        left: (.5 + (cursor?.x ?? 0) / columns) * 100 + '%',
                        top: (.5 + (cursor?.z ?? 0) / rows) * 100 + '%'
                    }}
                />
            </div>
            <div className="row">
                {directions.map((direction) => (
                    <button key={direction.code} onClick={() => place(direction)}>{direction.label}</button>
                ))}
            </div>
        </section>
    );
}
