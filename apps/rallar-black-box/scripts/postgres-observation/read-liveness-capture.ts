export function readLivenessCapture(env: NodeJS.ProcessEnv): boolean {
    const capture = env.RALLAR_BLACK_BOX_CAPTURE_LIVENESS;
    if (capture === undefined || capture === 'false') {
        return false;
    }
    if (capture !== 'true' || env.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control') {
        throw new Error('Liveness capture requires true under dispatch-control or false');
    }
    return true;
}
