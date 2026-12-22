/**
 * `/login`, driven through its development sign-in panel.
 */
class AdminLoginPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.devPanel = page.getByRole('region', { name: 'Development sign-in' });
  }

  async goto() {
    await this.page.goto('/login');
  }

  /**
   * Sign in as any address by typing it.
   *
   * @param {string} email
   */
  async login(email) {
    await this.devPanel.getByLabel('Any email').fill(email);
    await this.devPanel.getByRole('button', { name: 'Sign in as this email' }).click();
  }

  async waitForLoginSuccess() {
    await this.page.waitForURL(/\/admin(\?.*)?$/, { timeout: 20000 });
    await this.page.waitForSelector('h1:has-text("Dashboard")', { timeout: 20000 });
  }
}

module.exports = { AdminLoginPage };
