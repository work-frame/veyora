import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { AddressRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import type { AddressResponse, createAddressBody, updateAddressBody } from './addresses.schemas.ts';

export const MAX_ADDRESSES = 20;

const toAddress = (row: AddressRow): AddressResponse => ({
  id: row.id,
  label: row.label,
  recipientName: row.recipient_name,
  phone: row.phone,
  street: row.street,
  landmark: row.landmark,
  city: row.city,
  state: row.state,
  isDefault: row.is_default,
  createdAt: row.created_at.toISOString(),
});

const notFound = () => new AppError('NOT_FOUND', 'Address not found.');

/** Every method takes the signed-in user's ID, and never reaches another customer's rows. */
export function createAddressService(db: Database) {
  const owned = (tx: Database, userId: string) =>
    tx.selectFrom('addresses').selectAll().where('user_id', '=', userId).orderBy('is_default', 'desc').orderBy('created_at').orderBy('id');

  /**
   * Changes to one customer's addresses take turns, so the limit and the single
   * default hold. This lock does not hold up carts, which only refer to the user.
   */
  const change = <T>(userId: string, run: (tx: Database, addresses: AddressRow[]) => Promise<T>): Promise<T> =>
    db.transaction().execute(async (tx) => {
      await tx.selectFrom('users').select('id').where('id', '=', userId).forNoKeyUpdate().executeTakeFirstOrThrow();
      return run(tx, await owned(tx, userId).execute());
    });

  const clearDefault = (tx: Database, userId: string) =>
    tx.updateTable('addresses').set({ is_default: false }).where('user_id', '=', userId).where('is_default', '=', true).execute();

  return {
    /** The default first, then the oldest. */
    async list(userId: string): Promise<AddressResponse[]> {
      return (await owned(db, userId).execute()).map(toAddress);
    },

    /** The first address is always the default. */
    create(userId: string, input: z.output<typeof createAddressBody>): Promise<AddressResponse> {
      return change(userId, async (tx, addresses) => {
        if (addresses.length >= MAX_ADDRESSES) {
          throw new AppError('CONFLICT', `You can save up to ${MAX_ADDRESSES} addresses. Delete one you no longer need first.`);
        }
        const isDefault = input.isDefault || addresses.length === 0;
        if (isDefault) await clearDefault(tx, userId);
        const row = await tx
          .insertInto('addresses')
          .values({
            user_id: userId,
            label: input.label,
            recipient_name: input.recipientName,
            phone: input.phone,
            street: input.street,
            landmark: input.landmark,
            city: input.city,
            state: input.state,
            is_default: isDefault,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return toAddress(row);
      });
    },

    /** The default stays the default until another address takes its place, as on the account page. */
    update(userId: string, id: string, input: z.output<typeof updateAddressBody>): Promise<AddressResponse> {
      return change(userId, async (tx, addresses) => {
        const current = addresses.find((a) => a.id === id);
        if (!current) throw notFound();
        const isDefault = current.is_default || input.isDefault === true;
        if (isDefault && !current.is_default) await clearDefault(tx, userId);
        const row = await tx
          .updateTable('addresses')
          .set({
            label: input.label ?? current.label,
            recipient_name: input.recipientName ?? current.recipient_name,
            phone: input.phone ?? current.phone,
            street: input.street ?? current.street,
            landmark: input.landmark ?? current.landmark,
            city: input.city ?? current.city,
            state: input.state ?? current.state,
            is_default: isDefault,
          })
          .where('id', '=', id)
          .where('user_id', '=', userId)
          .returningAll()
          .executeTakeFirstOrThrow();
        return toAddress(row);
      });
    },

    /** Deleting the default makes the oldest remaining address the default. */
    remove(userId: string, id: string): Promise<void> {
      return change(userId, async (tx, addresses) => {
        const current = addresses.find((a) => a.id === id);
        if (!current) throw notFound();
        await tx.deleteFrom('addresses').where('id', '=', id).where('user_id', '=', userId).execute();
        const next = addresses.find((a) => a.id !== id);
        if (current.is_default && next) {
          await tx.updateTable('addresses').set({ is_default: true }).where('id', '=', next.id).where('user_id', '=', userId).execute();
        }
      });
    },
  };
}
