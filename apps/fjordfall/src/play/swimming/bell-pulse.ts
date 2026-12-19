// A short squeeze pushes water out, followed by a longer refill.
export function bellPulse(ticks: number) {
    const phase = ticks % 60;
    const squeeze = phase <= 15 ? phase / 15 : (60 - phase) / 45;
    return .5 - .5 * Math.cos(squeeze * Math.PI);
}
