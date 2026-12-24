/** The key `scripts/mock-shipstation.mjs` accepts. */
const MOCK_KEY = 'mock-shipstation-key-for-local-use';

/**
 * Connect ShipStation in the setup wizard with an API key.
 *
 * Whether signing in is offered ahead of it is a platform-wide switch, which another spec may have on.
 *
 * @param {import('@playwright/test').Page} page - On the wizard's ShipStation step.
 */
async function connectWithKey(page) {
  const instead = page.getByRole('button', { name: 'Use an API key instead' });
  const key = page.getByLabel(/ShipStation API key/);
  await instead.or(key).waitFor();
  if (await instead.isVisible()) await instead.click();
  await key.fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();
}

module.exports = { MOCK_KEY, connectWithKey };
