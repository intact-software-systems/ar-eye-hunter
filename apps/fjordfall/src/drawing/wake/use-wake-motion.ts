import { useMemo, useState } from 'react';

import { sampleAnimation } from '../../parts/animation/animation.ts';
import { motionPreview, type QuickMotion } from '../../swimming/motion-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { replyPose } from './reply-pose.ts';
import { wakePose, wakeTravel } from './wake-pose.ts';

export function useWakeMotion(model: WorldObject) {
    const [motion, choose] = useState<QuickMotion>('Bob');
    const [repeat, replay] = useState(0);
    const [still, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const quick = useMemo(() => motionPreview(model, motion), [model, motion, repeat]);
    const clip = useMemo(() => {
        const original = quick.motion.clip;
        if (!still) {
            return original;
        }
        const pose = sampleAnimation(original, repeat % 2 ? .87 : .37);
        return { ...original, keys: [{ ...pose, time: 0 }] };
    }, [quick, still, repeat]);

    const [reply, invite] = useState<{ side: -1 | 1; }>();
    const travel = useMemo(() => wakeTravel(model.sketch), [model.sketch]);
    const breathe = useMemo(() => {
        const motion = { clip, still, travel };
        let elapsed = 0;
        return (dt: number) => {
            elapsed += dt;
            return wakePose(motion, elapsed);
        };
    }, [clip, still, travel]);
    const wake = useMemo(() => {
        if (!reply) {
            return breathe;
        }
        let seconds = 0;
        const invitation = { ...reply, travel };
        return (dt: number) => {
            seconds += dt;
            const frame = breathe(dt);
            return { ...frame, pose: replyPose(frame.pose, invitation, still ? .2 : seconds) };
        };
    }, [reply, still, breathe, travel]);

    return {
        motion,
        choose: (name: QuickMotion) => {
            invite(undefined);
            choose(name);
        },
        still,
        pause: (value: boolean) => {
            invite(undefined);
            pause(value);
        },
        invite,
        reply,
        wake,
        again: () => reply && !still ? invite({ ...reply }) : replay(repeat + 1),
        clip,
        world: quick.world,
        track: quick.motion
    };
}
