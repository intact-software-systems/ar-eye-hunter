import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import * as THREE from 'three';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { loopView } from './loop-view.tsx';
import { releaseArea } from './release-area.ts';
import './park-fish.css';

interface ParkingProps {
    readonly world: FjordWorld;
    readonly move: (water: GroundPoint) => void;
    readonly hold: (point: GroundPoint | undefined) => void;
}

export function ParkFish({ world, move, hold }: ParkingProps) {
    const fish = world.objects.at(-1)!;
    const check = useMemo(() => releaseArea(world), [world]);
    const pointer = useRef<number | undefined>(undefined);
    const [notice, show] = useState('');
    useEffect(() => {
        pointer.current = undefined;
        show('');
    }, [world]);
    function waterAt(event: PointerEvent<HTMLDivElement>) {
        const box = event.currentTarget.getBoundingClientRect();
        const x = (event.clientX - box.left) / box.width;
        const y = (event.clientY - box.top) / box.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) {
            return;
        }
        const view = loopView(fish);
        const camera = new THREE.PerspectiveCamera(verticalFovDegrees, box.width / box.height, nearClip, 300);
        camera.position.set(view.x, view.y, view.z);
        camera.rotation.set(view.pitch, 0, 0, 'YXZ');
        camera.updateMatrixWorld();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(2 * x - 1, 1 - 2 * y), camera);
        const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), .12), new THREE.Vector3());
        return hit && check(hit);
    }
    function drag(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerId !== pointer.current) {
            return;
        }
        const result = waterAt(event);
        hold(result?.water);
        show(result?.issue ?? (result ? 'Fits here' : 'Move back over water'));
    }
    function cancel() {
        pointer.current = undefined;
        hold(undefined);
        show('');
    }
    function park(result: ReturnType<typeof check>) {
        if (!result.water) {
            show(result.issue);
            return;
        }
        show('Fits here');
        if (result.water.x !== fish.x || result.water.z !== fish.z) {
            move(result.water);
        }
    }
    return (
        <div
            className="park-fish"
            role="group"
            aria-label="Move fish in water"
            tabIndex={0}
            onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) {
                    cancel();
                    return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                pointer.current = event.pointerId;
                drag(event);
            }}
            onPointerMove={drag}
            onLostPointerCapture={() => {
                if (pointer.current !== undefined) {
                    cancel();
                }
            }}
            onPointerCancel={cancel}
            onPointerUp={(event) => {
                if (pointer.current !== event.pointerId) {
                    return;
                }
                const result = waterAt(event);
                cancel();
                if (result) {
                    park(result);
                }
            }}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && pointer.current !== undefined) {
                    event.preventDefault();
                    cancel();
                    return;
                }
                const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
                const z = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
                if (x || z) {
                    event.preventDefault();
                    park(check({ x: fish.x + x, z: fish.z + z }));
                }
            }}
        >
            <span role="status">{notice || 'Tap or drag in water'}</span>
        </div>
    );
}
