import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import type { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { useEffect, useRef, useState, type RefObject } from 'react';

interface GuestBookingPreviewView {
    readonly preview: GroupSessionPreview | null;
    readonly readError: string | null;
    readonly refresh: RefObject<() => void>;
}

/** Coalesce private notices during a snapshot read and recover the current booking on foreground return. */
export function useGuestBookingPreview(booking: GuestSessionBooking): GuestBookingPreviewView {
    const [preview, setPreview] = useState<GroupSessionPreview | null>(null);
    const [readError, setReadError] = useState<string | null>(null);
    const refresh = useRef<() => void>(() => {});

    useEffect(() => {
        const lifetime = new AbortController();
        const activity = new BrowserActivity();
        let stopWatch: (() => void) | undefined;
        let reading = false;
        let pending = false;
        async function read(): Promise<void> {
            if (reading) { pending = true; return; }
            reading = true;
            do {
                pending = false;
                try {
                    const view = await booking.preview(lifetime.signal);
                    if (!lifetime.signal.aborted) {
                        setPreview(view);
                        if (view && !stopWatch) stopWatch = booking.watch(refresh.current);
                        if (!view) {
                            stopWatch?.();
                            stopWatch = undefined;
                        }
                        setReadError(null);
                    }
                } catch (failure) {
                    if (!lifetime.signal.aborted) setReadError(toError(failure).message);
                }
            } while (pending && !lifetime.signal.aborted);
            reading = false;
        }
        refresh.current = () => void read();
        const stopActivity = activity.onChange(() => { if (activity.isActive()) void read(); });
        void read();
        return () => {
            lifetime.abort();
            refresh.current = () => {};
            stopWatch?.();
            stopActivity();
        };
    }, [booking]);

    return { preview, readError, refresh };
}
