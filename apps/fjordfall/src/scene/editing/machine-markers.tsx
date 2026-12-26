import {
    useContext,
    useEffect,
    useRef
} from 'react';

import { MachineTrace } from '../../world/build/machine-connections.tsx';
import type { FjordScene } from '../fjord-scene.ts';

export function MachineMarkers({ scene }: { readonly scene: FjordScene; }) {
    const trace = useContext(MachineTrace);
    const overlay = useRef<SVGSVGElement>(null);
    const active = trace?.active;
    useEffect(() => {
        if (active && overlay.current) {
            scene.link = { from: active.source, to: active.target, overlay: overlay.current };
            scene.draw();
            return () => {
                scene.link = undefined;
            };
        }
    }, [scene, active]);
    if (!trace || !active) {
        return null;
    }
    return (
        <div className="machine-markers">
            <svg
                className="target-link"
                ref={overlay}
                role="img"
                aria-label={active.description}
                data-part={active.part}
            >
                <path stroke="#102337" strokeWidth="7" fill="none" />
                <path stroke="#60edc3" strokeWidth="3" fill="none" />
                <circle r="6" stroke="#102337" strokeWidth="2" fill="#ffbf69" />
                <circle r="6" stroke="#102337" strokeWidth="2" fill="#60edc3" />
                <polygon points="-8,-8 8,0 -8,8" stroke="#102337" fill="#60edc3" strokeWidth="2" />
            </svg>
            <button aria-label={'Trace ' + active.start} onClick={() => trace.marker(active.source)}>Switch</button>
            <button aria-label={'Trace ' + active.end} onClick={() => trace.marker(active.target)}>
                {active.clip.length > 8 ? 'Part' : active.clip}
            </button>
        </div>
    );
}
