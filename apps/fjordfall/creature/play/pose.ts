export type Motion = 'settle' | 'wake' | 'hop';

export interface Pose {
    readonly lift: number;
    readonly stretch: number;
    readonly tilt: number;
    readonly open: number;
    readonly gaze: number;
}

export function pose(elapsed: number, reduced: boolean, motion: Motion): Pose {
    if (reduced || elapsed < 0) {
        return { lift: 0, stretch: 1, tilt: 0, open: 1, gaze: 0 };
    }

    if (motion === 'settle') {
        const stretch = 1 - .028 * computePulse(elapsed, 100, 100) + .012 * computePulse(elapsed, 270, 150);
        return { lift: 0, stretch, tilt: 0, open: 1, gaze: 0 };
    }

    if (elapsed >= 950) {
        const idle = elapsed % 8900;
        const blink = computePulse(idle, 2850, 85) + computePulse(idle, 6640, 100);
        const gaze = .21 * computePulse(idle, 2050, 470) - .18 * computePulse(idle, 5530, 620);
        return { lift: 0, stretch: 1, tilt: 0, open: 1 - .93 * blink, gaze };
    }

    const hop = computeArc(elapsed, 150, 550);
    const rebound = computeArc(elapsed, 650, 830);
    const crouch = computePulse(elapsed, 95, 95);
    const spring = computePulse(elapsed, 215, 90);
    const landing = computePulse(elapsed, 600, 85);
    const settle = computePulse(elapsed, 865, 85);
    const closed = motion === 'wake'
        ? computePulse(Math.max(80, elapsed), 80, 180)
        : computePulse(elapsed, 100, 70);
    return {
        lift: .25 * hop + .05 * rebound,
        stretch: 1 - .18 * crouch + .15 * spring - .16 * landing + .06 * rebound - .045 * settle,
        tilt: .13 * computePulse(elapsed, 350, 200) - .05 * computePulse(elapsed, 740, 90),
        open: 1 - .93 * closed + .08 * computePulse(elapsed, 340, 170),
        gaze: 0
    };
}

function computeArc(elapsed: number, takeoff: number, landing: number): number {
    const progress = (elapsed - takeoff) / (landing - takeoff);
    return Math.max(0, 4 * progress * (1 - progress));
}

function computePulse(elapsed: number, peak: number, halfDuration: number): number {
    const distance = Math.abs(elapsed - peak) / halfDuration;
    return distance >= 1 ? 0 : (1 + Math.cos(Math.PI * distance)) / 2;
}
