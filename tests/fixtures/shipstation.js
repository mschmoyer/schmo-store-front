/** The key `scripts/mock-shipstation.mjs` accepts. */
const MOCK_KEY = 'mock-shipstation-key-for-local-use';

/**
 * Connect ShipStation in the setup wizard with an API key, the way that is not offered first.
 *
 * @param {import('@playwright/test').Page} page - On the wizard's ShipStation step.
 */
async function connectWithKey(page) {
  await page.getByRole('button', { name: 'Use an API key instead' }).click();
  await page.getByLabel(/API key/i).first().fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();
}

module.exports = { MOCK_KEY, connectWithKey };
