const fs = require('fs');
const path = require('path');

/**
 * The database the dev server is using, for specs that check a figure against its source.
 *
 * @returns {string} `DATABASE_URL`, from the environment or `.env.local`.
 */
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = path.join(__dirname, '..', '..', '.env.local');
  const match = fs.existsSync(file) && /^DATABASE_URL=(.*)$/m.exec(fs.readFileSync(file, 'utf8'));
  if (!match) throw new Error('DATABASE_URL is not set. Run `npm run setup:local`.');
  return match[1].trim();
}

module.exports = { databaseUrl };
