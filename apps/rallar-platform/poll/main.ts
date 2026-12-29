import { PollAuthority } from '../../../examples/shared-deadline-poll/poll-authority.ts';
import { pollResultText } from '../../../examples/shared-deadline-poll/poll-phase.ts';

const hold = document.querySelector<HTMLButtonElement>('#hold')!;
const now = document.querySelector<HTMLButtonElement>('#now')!;
const cutoff = document.querySelector<HTMLButtonElement>('#cutoff')!;
const result = document.querySelector('output')!;
const schedule = { opensAtEpochMs: 0, closesAtEpochMs: 10_000 };
const sentAt = schedule.closesAtEpochMs - 1_000;

result.value = 'Voting open · 1 second left';
hold.disabled = false;
hold.onclick = () => {
    hold.disabled = true;
    result.value = 'Yes in transit · 1 second left';
    now.disabled = false;
    cutoff.disabled = false;
};
now.onclick = () => void deliverBallot(sentAt);
cutoff.onclick = () => void deliverBallot(schedule.closesAtEpochMs);

async function deliverBallot(receivedAt: number): Promise<void> {
    now.disabled = true;
    cutoff.disabled = true;
    const room = { applicationId: 'platform', workspaceId: 'exercise', groupId: 'poll' };
    const poll = new PollAuthority(room, schedule, () => receivedAt);
    const record = await poll.vote('voter', 'yes');
    const receipt = pollResultText({
        phase: record.closed ? 'Voting closed · Results' : 'Voting open',
        checkingReceipt: false,
        retryingFinalRead: false,
        unacknowledged: undefined,
        record
    });
    result.value = `Sent at ${sentAt / 1000}s · Received at ${receivedAt / 1000}s · Cutoff ${
        schedule.closesAtEpochMs / 1000
    }s · ${receipt}`;
}
