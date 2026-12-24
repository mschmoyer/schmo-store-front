# ShipStation product links

Each item here (a product, or one size or color of it) stores the ID of the ShipStation product it came
from. **Stock and orders do not use it. They go by SKU.** The link only lets a sync follow a product whose
SKU changed, fill in a missing weight and, for a product without options, keep its details up to date.

## What each warning means

| Warning | Meaning | Stock and orders | What to do |
|---|---|---|---|
| ShipStation has 2 products with SKU X (IDs …) | A real duplicate | Work by SKU | In ShipStation, give each its own SKU or keep one |
| X here has an old link to ShipStation's Y | The link predates X's SKU. X has its own product there | Work | Nothing, or [repair it](#repairing-an-old-link) |
| X here has an old link to a product ShipStation no longer lists | The linked product was removed, replaced or hidden | Work | [Repair it](#repairing-an-old-link) |
| X here is Y in ShipStation, so its stock is not updating | One item, two SKUs, and ShipStation has no X | **Stopped** | Make the SKUs match, on whichever side is wrong |
| ShipStation's Y was linked to X here, but Y is another item here | The link and the SKU name different items | Y works; check X | Decide which item Y really is |

An old link usually comes from giving a synced product options. One size keeps the original product's stock,
history and link, and gets a new SKU.

## Repairing an old link

Do this one item at a time, after a sync on the fixed version. Earlier versions reported duplicates that did
not exist, so do not act on their warnings.

1. **Sync, and copy the two IDs** from the item's warning: the old one and the right one.
2. **Look at both in ShipStation.** The right one must have exactly this item's SKU, and be this item.
3. **Decide about the old one first.** Once nothing here is linked to it, the next sync imports it as a new
   product, on sale if it is active there. If it is no longer sold, make it inactive in ShipStation, after
   checking that no open order, bundle or stock needs it. Sync again. If the warning still names it, it is
   still listed and will arrive here as a hidden draft. If it is still needed, leave the link alone.
4. **Back up**, for example with a Neon branch.
5. **Look, then write.** Without `--confirm` it only shows the change.

   ```bash
   DATABASE_URL=... npm run shipstation:relink -- --store <slug> --sku <SKU> --from <old ID> --to <right ID>
   ```

6. **Sync again.** The warning should be gone and the number of products unchanged, apart from step 3.

To undo it, swap `--from` and `--to`, before the next sync if you can: a sync may link the old product to
something new, and the command refuses an ID that is in use.

The command changes `shipstation_product_id` on one item. It refuses when the item is not linked to `--from`
any more, or when `--to` belongs to another item.

**Do not repair a link by deleting the size and adding it again.** That writes off its stock and starts its
history over. Do not clear the link either: that also frees the old product to be imported.
