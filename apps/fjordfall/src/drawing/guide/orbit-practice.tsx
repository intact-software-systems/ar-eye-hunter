import { useRef, useState } from 'react';

import { ModelPreview } from '../../controls/tricks/trick-stage.tsx';
import { createObject, createWorld } from '../../world/fjord-world.ts';
import { createTrout } from '../create-trout.ts';

export function OrbitPractice() {
    const [drawing] = useState(() =>
        createObject({ ...createWorld('tour'), sketch: createTrout() }, 'trout', { x: 0, z: 0 })
    );
    const [yaw, turn] = useState(0);
    const drag = useRef<{ pointer: number; x: number; start: number; } | undefined>(undefined);
    return (
        <>
            <div
                className="orbit-practice"
                onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) {
                        return;
                    }
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { pointer: event.pointerId, x: event.clientX, start: yaw };
                }}
                onPointerMove={(event) => {
                    const held = drag.current;
                    if (held?.pointer === event.pointerId) {
                        turn(held.start + (event.clientX - held.x) * Math.PI / event.currentTarget.clientWidth);
                    }
                }}
                onLostPointerCapture={() => {
                    drag.current = undefined;
                }}
            >
                <ModelPreview drawing={drawing} level={1} paused label="Practice trout" yaw={yaw} />
            </div>
            <div className="row">
                <small>Drag to turn</small>
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn trout</button>
            </div>
        </>
    );
}
