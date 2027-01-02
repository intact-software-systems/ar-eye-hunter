import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

const interfaces = [
    { id: 'en', type: 'Type the word', completed: 'Completed' },
    { id: 'nb', type: 'Skriv ordet', completed: 'Fullført' },
    { id: 'ja', type: '単語を入力', completed: '入力回数' }
];

test('warm-up keeps keyboard focus across all four courses and three menu languages on a narrow phone', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 320, height: 480 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/beacon-dash');
    const language = page.getByRole('combobox', { name: /Language|Språk|言語/ });
    const track = page.getByRole('combobox', { name: /Course|Løype|コース/ });
    for (const menu of interfaces) {
        await language.selectOption(menu.id);
        for (const course of ['ja-kana', 'ja-romaji', 'en', 'nb']) {
            await track.selectOption(course);
            const field = page.getByRole('textbox', { name: menu.type });
            await field.click();
            if (course === 'ja-kana') {
                await commitReading(page, field);
            }
            else if (course === 'nb') {
                await field.pressSequentially('b');
                await page.getByRole('button', { name: 'Ø' }).click();
                await page.keyboard.type('lge');
            }
            else {
                await field.pressSequentially(course === 'en' ? 'lighthouse' : 'sima');
            }
            await expect(field).toHaveValue('');
            await expect(page.getByText(menu.completed + ' · 1', { exact: true })).toBeVisible();
            await expect(field).toBeFocused();
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
        }
    }
    await page.reload();
    await expect(language).toHaveValue('ja');
});

async function commitReading(page: Page, field: Locator) {
    const keyboard = await page.context().newCDPSession(page);
    try {
        await keyboard.send('Input.imeSetComposition', { text: 'しま', selectionStart: 2, selectionEnd: 2 });
        await expect(field).toHaveValue('しま');
        await keyboard.send('Input.insertText', { text: 'シマ' });
    }
    finally {
        await keyboard.detach();
    }
}

test('the Party library explains Beacon Dash in the player’s chosen language', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/');
    const card = page.getByRole('link', { name: /Beacon Dash/ });
    await expect(card).toContainText('Typing · 2–6 players', { timeout: 30000 });
    await page.getByRole('button', { name: 'How to play' }).click();
    const rules = page.getByRole('dialog');
    await expect(rules).toContainText('Five 20-second heats');
    await page.keyboard.press('Escape');
    await card.click();
    await page.getByRole('combobox', { name: 'Language' }).selectOption('nb');
    await expect(page.getByRole('button', { name: 'Start Beacon Dash' })).toBeVisible();
    await page.goto('/');
    await expect(card).toContainText('Skrivekonkurranse · 2–6 spillere');
    await page.getByRole('button', { name: 'How to play' }).click();
    await expect(rules).toContainText('Fem runder på 20 sekunder');
});
