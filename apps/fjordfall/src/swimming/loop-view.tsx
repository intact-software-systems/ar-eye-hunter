import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { swimIssue } from '../play/swim-issue.ts';
import type { SwimPoint } from '../play/swim.ts';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';

export function loopView(fish: WorldObject) {
    const radius = Math.max(3, ...fish.swim!.route.map((p) => Math.hypot(p.x - fish.x, p.z - fish.z, p.depth)));
    return { x: fish.x, y: radius * 2 - .12, z: fish.z + radius * 1.5, pitch: -Math.atan2(2, 1.5), yaw: 0 };
}

export function LoopOverlay({ world, change }: { world: FjordWorld; change: (points: readonly SwimPoint[]) => void; }) {
    const fish = world.objects.at(-1)!;
    const [notice, setNotice] = useState('');
    useEffect(() => setNotice(''), [fish]);
    const overlay = useRef<SVGSVGElement>(null);
    const [size, resize] = useState({ width: 1, height: 1 });
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => resize(entry.contentRect));
        observer.observe(overlay.current!);
        return () => observer.disconnect();
    }, []);
    const route = fish.swim!.route;
    const view = loopView(fish);
    const camera = new THREE.PerspectiveCamera(verticalFovDegrees, size.width / size.height, nearClip, 300);
    camera.position.set(view.x, view.y, view.z);
    camera.rotation.set(view.pitch, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    const start = { x: fish.x, z: fish.z, depth: .12 };
    const points = [start, ...route].map((p) => {
        const pos = new THREE.Vector3(p.x, -p.depth, p.z).project(camera);
        return { x: (1 + pos.x) * size.width / 2, y: (1 - pos.y) * size.height / 2 };
    });
    return (
        <>
            {notice && <span className="loop-notice" role="alert">{notice}</span>}{' '}
            <svg
                ref={overlay}
                className="loop-overlay"
                aria-label="Edit loop in 3D"
                onClick={(event) => {
                    if (route.length >= 32) {
                        return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    const ray = new THREE.Raycaster();
                    ray.setFromCamera(
                        new THREE.Vector2(
                            2 * (event.clientX - rect.left) / rect.width - 1,
                            1 - 2 * (event.clientY - rect.top) / rect.height
                        ),
                        camera
                    );
                    const depth = route.at(-1)?.depth ?? start.depth;
                    const hit = ray.ray.intersectPlane(
                        new THREE.Plane(new THREE.Vector3(0, 1, 0), depth),
                        new THREE.Vector3()
                    );
                    if (hit) {
                        const points = [...route, {
                            x: Math.round(hit.x * 10) / 10,
                            z: Math.round(hit.z * 10) / 10,
                            depth
                        }];
                        const issue = swimIssue({
                            ...fish,
                            swim: { ...fish.swim!, mode: 'Follow path', route: points }
                        }, world);
                        if (issue) {
                            setNotice(issue);
                            return;
                        }
                        change(points);
                    }
                }}
            >
                <polygon
                    points={points.map((p) => p.x + ',' + p.y).join(' ')}
                    stroke="var(--mint)"
                    strokeWidth="3"
                    fill="none"
                />
                {points.map((p, index) => (
                    <circle
                        key={index}
                        cx={p.x}
                        cy={p.y}
                        r="5"
                        stroke="#102033"
                        strokeWidth="2"
                        fill={index === route.length ? 'orange' : 'white'}
                    />
                ))}
            </svg>
        </>
    );
}
