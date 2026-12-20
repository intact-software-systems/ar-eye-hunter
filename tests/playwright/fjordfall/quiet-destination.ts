import {
    expect,
    test,
    type Page
} from '@playwright/test';
export async function destination(page: Page, name: string) {
    const panel = page.getByRole('dialog', { name, exact: true });
    await expect(panel).toBeVisible();
    await expect(page.locator('dialog[open]:visible')).toHaveCount(1);
    for (const [width, height] of [[390, 780], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        const box = (await panel.boundingBox())!;
        expect(Math.abs(height - box.height)).toBeLessThan(2);
        expect(Math.min(box.x, width - box.x - box.width)).toBeLessThan(2);
        await page.screenshot({ path: test.info().outputPath(name + '-' + width + '.jpg'), quality: 80 });
    }
}
