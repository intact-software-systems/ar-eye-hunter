import type {
    RallarDirectorRelaySendResult,
    RallarDirectorStatus
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { LatestValueTimer } from '@shared/resilience/timing/latest-value-timer.ts';

const DIRECTOR_SYNC_SNAPSHOT_WINDOW_MS = 250;

export namespace BrowserDirectorSyncSnapshotWindow {
    export interface Input {
        /** The relay's timers, which close the window. */
        readonly timers: Timers;
        /** Whether the relay config reads a snapshot. */
        readonly readsSnapshot: boolean;
        /** The relay's current director status. */
        readStatus(): RallarDirectorStatus;
        /**
         * Whether the relay may send now: it runs, its auth session lives, and its page is connected and directs the
         * room; a relay whose auth session ended stops.
         */
        canSendOnTimer(): boolean;
        /** The relay's timer snapshot send. */
        sendSnapshotOnTimer(): void;
    }
}

/**
 * A director's sync snapshot window. The first sync request opens a 250 ms window, later ones join it, and one
 * snapshot, read when it closes, answers them all. A relay whose page becomes the director opens one as well.
 */
export class BrowserDirectorSyncSnapshotWindow {
    private readonly input: BrowserDirectorSyncSnapshotWindow.Input;
    private readonly closeTimer: LatestValueTimer<void>;
    private directedAppointment: string | undefined;

    public constructor(input: BrowserDirectorSyncSnapshotWindow.Input) {
        this.input = input;
        this.closeTimer = new LatestValueTimer(input.timers);
        this.directedAppointment = toDirectedAppointment(input.readStatus());
    }

    public joinRoomRequest(): void {
        if (this.input.readsSnapshot && this.input.canSendOnTimer()) {
            this.join();
        }
    }

    /**
     * Joins the window and answers `sent`. Undefined means there is no window to join, or the director is stale, and
     * the session sends the request as a command, whose refusal is the answer.
     */
    public joinOwnRequest(): RallarDirectorRelaySendResult | undefined {
        if (!this.input.readsSnapshot || !this.input.canSendOnTimer()) {
            return undefined;
        }
        if (!this.input.readStatus().isFresh) {
            return undefined;
        }
        this.join();
        return { status: 'sent' };
    }

    /**
     * A running relay whose page becomes the director opens the window, because the requests its predecessor
     * acknowledged and did not answer are owed a snapshot and receivers accept one only from their current director.
     */
    public observeAppointment(): void {
        const appointment = toDirectedAppointment(this.input.readStatus());
        if (appointment === undefined || appointment === this.directedAppointment) {
            return;
        }
        this.directedAppointment = appointment;
        this.joinRoomRequest();
    }

    public cancel(): void {
        this.closeTimer.cancel();
    }

    private join(): void {
        this.closeTimer.schedule(undefined, DIRECTOR_SYNC_SNAPSHOT_WINDOW_MS, () => this.input.sendSnapshotOnTimer());
    }
}

/**
 * An appointment is its epoch and its server time: a resignation deletes the appointment, so the next one restarts at
 * epoch 1, and neither field changes while the page keeps it.
 */
function toDirectedAppointment(status: RallarDirectorStatus): string | undefined {
    const appointment = status.appointment;
    return status.isDirector && appointment ? `${appointment.epoch}:${appointment.appointedAtEpochMs}` : undefined;
}
