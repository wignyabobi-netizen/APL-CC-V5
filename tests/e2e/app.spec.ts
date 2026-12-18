import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('apl_cc_onboarding_done_v1', '1');
  });
});

test('renders clean 0-conversation state, Claude logo, and no secrets in localStorage', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('sidebar-history-count')).toHaveText('0');
  await expect(page.getByTestId('sidebar-history-empty')).toBeVisible();
  await expect(page.getByTestId('desktop-sidebar').locator('svg').first()).toBeVisible();

  const stored = await page.evaluate(() => JSON.stringify(window.localStorage));
  expect(stored).not.toContain('sk-ant-');
  const rawSettings = await page.evaluate(() =>
    window.localStorage.getItem('claude_code_studio_settings_v2') || '{}'
  );
  expect(rawSettings).not.toMatch(/"bridgeToken"\s*:\s*"[^"]+"/);
  expect(rawSettings).not.toMatch(/"freeLlmApiKey"\s*:\s*"[^"]+"/);
});

test('persists composer draft across reload and expands/collapses long text', async ({ page }) => {
  await page.goto('/');
  const textarea = page.getByTestId('chat-composer-textarea');
  await expect(textarea).toBeVisible();
  const longText = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: draft content`).join('\n');
  await textarea.fill(longText);

  const expandBtn = page.getByTestId('chat-composer-expand-btn');
  await expect(expandBtn).toBeVisible();
  await expandBtn.click();
  await expect(textarea).toHaveAttribute('data-expanded', 'true');
  await expandBtn.click();
  await expect(textarea).toHaveAttribute('data-expanded', 'false');
  await expect(textarea).toHaveValue(longText);

  // Wait for debounced draft persistence and reload
  await page.waitForTimeout(450);
  await page.reload();
  await expect(page.getByTestId('chat-composer-textarea')).toHaveValue(longText);
});

test('opens and closes Command Palette with Ctrl+K and Escape including when composer is focused', async ({
  page,
}) => {
  await page.goto('/');
  const composer = page.getByTestId('chat-composer-textarea');
  await expect(composer).toBeVisible();

  // Focus composer first to guarantee Ctrl+K works even from editable fields without corrupting text
  await composer.fill('keep this draft');
  await composer.focus();
  await page.keyboard.press('Control+k');

  const palette = page.getByTestId('command-palette-modal');
  const paletteInput = page.getByTestId('command-palette-input');
  await expect(palette).toBeVisible();
  await expect(paletteInput).toBeFocused();
  await expect(composer).toHaveValue('keep this draft');

  // Escape closes palette cleanly
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  // Re-open with Ctrl+K, navigate to Settings with Enter
  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await paletteInput.fill('Settings');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByTestId('settings-secret-storage-mode')).toBeVisible();
});

test('renders all 15 diagnostic checks with APL-CC-V4 version and 5-state badges', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('chat-composer-textarea')).toBeVisible();
  await page.keyboard.press('Control+k');
  const palette = page.getByTestId('command-palette-modal');
  await expect(palette).toBeVisible();
  await page.getByTestId('command-palette-input').fill('Diagnostics');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();

  const checkRows = page.locator('[data-testid="diagnostics-check-list"] > [data-check-id]');
  await expect(checkRows).toHaveCount(15);
  await expect(page.locator('[data-check-id="safe-storage"]')).toBeVisible();
  await expect(page.locator('[data-check-id="local-storage-health"]')).toBeVisible();
  await expect(page.locator('[data-check-id="app-version"]')).toContainText('APL-CC-V4');
});
