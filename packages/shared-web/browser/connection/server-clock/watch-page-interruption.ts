import type { BrowserActivity } from '../../browser-activity.ts';

export interface PageInterruptionWatch {
    /** Ends the watch and answers whether the page was hidden or offline at any time since it began. */
    stop(): boolean;
}

/** For a connect: one that failed on a page hidden meanwhile is left to the way back after a suspension. */
export function watchPageInterruption(
    activity: Pick<BrowserActivity, 'isActive' | 'onChange'>
): PageInterruptionWatch {
    let interrupted = !activity.isActive();
    const unsubscribe = activity.onChange(() => {
        interrupted ||= !activity.isActive();
    });
    return {
        stop: () => {
            unsubscribe();
            return interrupted;
        }
    };
}
