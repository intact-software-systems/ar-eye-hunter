import {
    useCallback,
    useEffect,
    useState
} from 'react';

import type { ButterflyTarget } from '../../scene/face/face-preview.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function useReducedMotion() {
    const [motion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
    const [reduced, reduce] = useState(motion.matches);
    useEffect(() => {
        const sync = () => reduce(motion.matches);
        motion.addEventListener('change', sync);
        return () => motion.removeEventListener('change', sync);
    }, [motion]);
    return reduced;
}

export function useButterflyGuide(item: WorldObject) {
    const [target, guide] = useState<ButterflyTarget>();
    const start = useCallback((scene: FjordScene) => scene.startFacePreview(item, target), [item, target]);
    const instruction = !target
        ? 'Tap to guide the butterfly'
        : target.x < -.2
        ? 'Butterfly left'
        : target.x > .2
        ? 'Butterfly right'
        : 'Butterfly centre';
    function point(event: React.MouseEvent) {
        if (!(event.target instanceof HTMLCanvasElement)) {
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const axis = (offset: number, extent: number) => Math.min(.89, Math.max(-.89, offset * 2 / extent - 1));
        const x = axis(event.clientX - rect.left, rect.width);
        const y = -axis(event.clientY - rect.top, rect.height);
        guide(target && Math.hypot(target.x - x, target.y - y) < .14 ? undefined : { x, y });
    }
    function move(event: React.KeyboardEvent) {
        if (event.target !== event.currentTarget) {
            return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            guide({ x: event.key === 'ArrowLeft' ? -.7 : .7, y: .2 });
        }
        else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            guide(undefined);
        }
    }
    return { start, point, move, instruction };
}
