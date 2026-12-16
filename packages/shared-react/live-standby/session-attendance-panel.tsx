import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';

interface AttendanceControls {
    readonly session: GroupSessionPreview;
    readonly busy: boolean;
    readonly start: () => void;
}

type SessionAttendancePanelProps = AttendanceControls | Pick<GroupSessionPreview, 'attendance'>;

export function SessionAttendancePanel(props: SessionAttendancePanelProps) {
    const attendance = 'session' in props ? props.session.attendance : props.attendance;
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
            {'session' in props && props.session.standbyOpen && (
                <button
                    type="button"
                    disabled={props.busy || props.session.serverNowEpochMs < props.session.schedule.startsAtEpochMs}
                    onClick={props.start}
                >
                    Start session and close standby
                </button>
            )}
        </section>
    );
}
