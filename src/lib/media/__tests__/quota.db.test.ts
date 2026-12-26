/**
 * @jest-environment node
 */

/** How much one store may keep. Real Postgres, because the rule has to hold for uploads sent together. */
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { newMerchant, removeMerchants } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { MAX_LIBRARY_BYTES } from '../limits';
import { storeMedia } from '../store';

const image = async () =>
  new File([new Uint8Array(await sharp(randomBytes(300), { raw: { width: 10, height: 10, channels: 3 } }).png().toBuffer())], 'a.png');

/** Say a store already has this many bytes, without writing them. */
const fill = (storeId: string, bytes: number) =>
  db.query(
    `INSERT INTO product_media (store_id, checksum, content_type, byte_size, bytes) VALUES ($1, repeat('0', 64), 'image/png', $2, '\\x00')`,
    [storeId, bytes]
  );

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(async () => {
  await removeMerchants();
  await getPool().end();
});

it('refuses an image past the limit, but not one the store already has, nor another store’s', async () => {
  const [full, other] = [await newMerchant(), await newMerchant()];
  const existing = await image();
  await storeMedia(full.storeId, existing);
  await fill(full.storeId, MAX_LIBRARY_BYTES);
  await expect(storeMedia(full.storeId, await image())).rejects.toMatchObject({ status: 413 });
  expect((await storeMedia(full.storeId, existing)).created).toBe(false);
  expect((await storeMedia(other.storeId, await image())).created).toBe(true);
});

it('lets only one of several uploads take the last space', async () => {
  const { storeId } = await newMerchant();
  const files = await Promise.all(Array.from({ length: 6 }, image));
  await fill(storeId, MAX_LIBRARY_BYTES - Math.max(...files.map((file) => file.size)) - 5);
  const results = await Promise.allSettled(files.map((file) => storeMedia(storeId, file)));
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
});
