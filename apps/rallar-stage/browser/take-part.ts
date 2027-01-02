import type { Page } from '@playwright/test';

interface PollFields {
    readonly question: string;
    readonly answers: readonly string[];
    readonly right?: string;
}

export async function startVote(host: Page, { question, answers, right }: PollFields): Promise<void> {
    await host.getByRole('button', { name: 'A vote' }).click();
    await host.getByLabel('Question', { exact: true }).fill(question);
    for (const [index, answer] of answers.entries()) {
        await host.getByLabel(`Answer ${index + 1}`).fill(answer);
    }
    if (right !== undefined) {
        await host.getByLabel('Right answer').selectOption({ label: `Answer ${answers.indexOf(right) + 1}` });
    }
    await host.getByRole('button', { name: 'Start the vote' }).click();
}

export async function ask(guest: Page, question: string): Promise<void> {
    await guest.getByLabel('Your question to the host').fill(question);
    await guest.getByRole('button', { name: 'Send the question' }).click();
}
