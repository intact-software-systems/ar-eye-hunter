import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';

interface SessionAttendancePanelProps {
    readonly session: GroupSessionPreview;
    readonly busy: boolean;
    readonly start: () => void;
}

export function SessionAttendancePanel({ session, busy, start }: SessionAttendancePanelProps) {
    const { attendance } = session;
    if (!attendance) {
        return null;
    }
    const nextDeadline = attendance.nextDeadlineEpochMs === null ? null : new Date(attendance.nextDeadlineEpochMs);
    return (
        <section aria-label="Live attendance">
            <h4>Live attendance</h4>
            <dl>
                <dt>Checked in</dt>
                <dd>{attendance.checkedIn}</dd>
                <dt>Awaiting entry</dt>
                <dd>{attendance.awaitingEntry}</dd>
                <dt>Outstanding offers</dt>
                <dd>{attendance.offered}</dd>
                <dt>Waiting</dt>
                <dd>{attendance.waiting}</dd>
            </dl>
            {nextDeadline && (
                <p>
                    Next expiry <time dateTime={nextDeadline.toISOString()}>{nextDeadline.toLocaleTimeString()}</time>
                </p>
            )}
            {session.standbyOpen && (
                <button
                    type="button"
                    disabled={busy || session.serverNowEpochMs < session.schedule.startsAtEpochMs}
                    onClick={start}
                >
                    Start session and close standby
                </button>
            )}
        </section>
    );
}
