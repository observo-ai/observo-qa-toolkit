import { test, expect } from '@playwright/test';
import { vars } from '../utils/observo-vars';
import { logInAndGetAToken } from './support/step-groups/log-in-and-get-a-token';
import { seedAWorkspace } from './support/step-groups/seed-a-workspace';

test.describe('Workspaces', () => {
  test(
    'Owner renames a workspace from its settings',
    { tag: ['@observo:DEMO-42'] },
    async ({ page }) => {
      // Preconditions: the case's step groups, in the case's order.
      await logInAndGetAToken(page, 'P1');
      await seedAWorkspace(page, 'P2');

      await test.step('Open the workspace settings', async () => {
        await page.getByRole('link', { name: await vars.get('workspace_name') }).click();
        await page.getByRole('link', { name: 'Settings' }).click();
        await expect(page.getByLabel('Workspace name')).toHaveValue(await vars.get('workspace_name'));
      });

      await test.step('Rename the workspace and save', async () => {
        await page.getByLabel('Workspace name').fill('Renamed workspace');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('heading', { name: 'Renamed workspace' })).toBeVisible();
      });
    },
  );
});
