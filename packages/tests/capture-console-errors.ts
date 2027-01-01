import { onTestFinished, vi } from 'vitest';

/** What the running test logs as an error from now on, by its text; none of it is printed. */
export function captureConsoleErrors(): readonly string[] {
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((first) => {
        logged.push(String(first));
    });
    onTestFinished(() => spy.mockRestore());
    return logged;
}
