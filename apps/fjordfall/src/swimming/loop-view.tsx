import {
    useContext,
    useEffect,
    useRef,
    useState
} from 'react';
import * as THREE from 'three';

import { swimIssue } from '../play/swimming/swim-issue.ts';
import type { SwimPoint } from '../play/swimming/swim.ts';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { LoopHandle } from './loop-handle.tsx';
import { LoopSelection } from './swim-path.tsx';

export function loopView(fish: WorldObject) {
    const radius = Math.max(3, ...fish.swim!.route.map((p) => Math.hypot(p.x - fish.x, p.z - fish.z, p.depth)));
    return { x: fish.x, y: radius * 2 - .12, z: fish.z + radius * 1.5, pitch: -Math.atan2(2, 1.5), yaw: 0 };
}

interface LoopProps {
    readonly world: FjordWorld;
    readonly change: (points: readonly SwimPoint[]) => void;
}

interface ScreenPoint {
    readonly x: number;
    readonly y: number;
}

function useLoopCamera(fish: WorldObject) {
    const overlay = useRef<SVGSVGElement>(null);
    const [size, resize] = useState({ width: 1, height: 1 });
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => resize(entry.contentRect));
        observer.observe(overlay.current!);
        return () => observer.disconnect();
    }, []);
    const view = loopView(fish);
    const camera = new THREE.PerspectiveCamera(verticalFovDegrees, size.width / size.height, nearClip, 300);
    camera.position.set(view.x, view.y, view.z);
    camera.rotation.set(view.pitch, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    const start = { x: fish.x, z: fish.z, depth: .12 };

    return { overlay, size, camera, start };
}

function useLoopEditor({ world, change }: LoopProps) {
    const fish = world.objects.at(-1)!;
    const [notice, setNotice] = useState('');

    const route = fish.swim!.route;
    const { overlay, size, camera, start } = useLoopCamera(fish);
    const { selected, select } = useContext(LoopSelection)!;
    const [drag, preview] = useState<{ index: number; x: number; y: number; }>();
    useEffect(() => {
        setNotice('');
        select(undefined);
        preview(undefined);
    }, [fish, select]);
    function commit(point: SwimPoint, index?: number) {
        if (index === undefined && route.length >= 32) {
            setNotice('Remove the last point to make room.');
            return;
        }
        const points = [...route];
        points[index ?? points.length] = point;
        const issue = swimIssue({ ...fish, swim: { ...fish.swim!, mode: 'Follow path', route: points } }, world);
        if (issue) {
            setNotice(issue);
            return;
        }
        change(points);
    }
    function place(x: number, y: number, index?: number) {
        const depth = (index === undefined ? route.at(-1) : route[index])?.depth ?? start.depth;
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(2 * x / size.width - 1, 1 - 2 * y / size.height), camera);
        const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), depth), new THREE.Vector3());
        if (hit) {
            commit({ x: Math.round(hit.x * 10) / 10, z: Math.round(hit.z * 10) / 10, depth }, index);
        }
    }
    const points = [start, ...route].map((p, i) => {
        if (drag && drag.index === i - 1) {
            return drag;
        }
        const pos = new THREE.Vector3(p.x, -p.depth, p.z).project(camera);
        return { x: (1 + pos.x) * size.width / 2, y: (1 - pos.y) * size.height / 2 };
    });
    function choose(index: number | undefined) {
        setNotice('');
        select(index);
    }
    return { route, overlay, selected, notice, points, choose, preview, commit, place };
}

export function LoopOverlay(props: LoopProps) {
    const { route, overlay, selected, notice, points, choose, preview, commit, place } = useLoopEditor(props);
    // Draw the selected handle last so a dive at the same spot cannot cover it.
    const handles = [...route.entries()];
    if (selected !== undefined && route[selected]) {
        handles.splice(selected, 1);
        handles.push([selected, route[selected]]);
    }
    return (
        <>
            {(notice || selected !== undefined) && (
                <span className="loop-notice" role="alert">{notice || 'Tap a new spot or use the arrow keys.'}</span>
            )}
            <svg
                ref={overlay}
                className="loop-overlay"
                aria-label="Edit loop in 3D"
                onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    place(event.clientX - rect.left, event.clientY - rect.top, selected);
                }}
            >
                <LoopLine points={points} />
                {handles.map(([index, point]) => (
                    <LoopHandle
                        key={index}
                        index={index}
                        position={points[index + 1]}
                        selected={selected === index}
                        choose={() => choose(selected === index ? undefined : index)}
                        nudge={(x, z) => commit({ ...point, x: point.x + x, z: point.z + z }, index)}
                        move={(x, y) => preview({ index, x, y })}
                        cancel={() => preview(undefined)}
                        drop={(x, y) => {
                            preview(undefined);
                            place(x, y, index);
                        }}
                    />
                ))}
            </svg>
            {route.length > 0 && (
                <select
                    className="loop-picker"
                    aria-label="Point to move"
                    value={selected ?? ''}
                    onChange={(event) => {
                        choose(event.target.value === '' ? undefined : Number(event.target.value));
                    }}
                >
                    <option value="">Move point…</option>
                    {route.map((point, index) => (
                        <option key={index} value={index}>Point {index + 1} · {point.depth} m</option>
                    ))}
                </select>
            )}
        </>
    );
}

function LoopLine({ points }: { readonly points: readonly ScreenPoint[]; }) {
    return (
        <>
            <polygon
                points={points.map((p) => p.x + ',' + p.y).join(' ')}
                stroke="white"
                strokeDasharray="5 4"
                strokeWidth="2.5"
                fill="none"
            />
            {points.map((p, i) => {
                const next = points[(i + 1) % points.length];
                const dx = next.x - p.x;
                const dy = next.y - p.y;
                if (Math.hypot(dx, dy) < 28) {
                    return null;
                }
                return (
                    <path
                        key={i}
                        fill="white"
                        d="M-5,-5 L6,0 L-5,5 L-2,0Z"
                        transform={'translate(' + (p.x + dx / 2) + ' ' + (p.y + dy / 2) + ') rotate(' +
                            Math.atan2(dy, dx) * 180 / Math.PI + ')'}
                    />
                );
            })}
            <circle cx={points[0].x} cy={points[0].y} r="5" stroke="#102033" strokeWidth="2" fill="white" />
        </>
    );
}
