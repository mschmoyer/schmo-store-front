import * as React from 'react';
import { IconSquare, IconSquareCheckFilled } from '@tabler/icons-react';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import styles from './Examples.module.css';

/** The example's orders. A made-up store, and the caption says so. */
const ORDERS = [
  ['Wireless headphones', '$129.00'],
  ['Desk speaker, black ×2', '$178.00'],
  ['USB-C charger', '$39.00'],
] as const;

/**
 * What asking about new orders looks like.
 *
 * @returns A short example conversation.
 */
export function ExampleChat(): React.JSX.Element {
  return (
    <figure className={styles.chat}>
      <p className={styles.question}>Any new orders?</p>
      <div>
        <p>Three since you last checked.</p>
        <ul>
          {ORDERS.map(([item, price]) => (
            <li key={item}>
              <span>{item}</span>
              <span className={styles.amount}>{price}</span>
            </li>
          ))}
        </ul>
        <p>
          <strong className={styles.amount}>$346.00</strong> in total. All three are in ShipStation.
        </p>
      </div>
      <figcaption>Example orders from a made-up store.</figcaption>
    </figure>
  );
}

/**
 * What the approval page asks, with every permission as it first stands.
 *
 * @returns A picture of it: nothing in it can be pressed.
 */
export function ExampleApproval(): React.JSX.Element {
  return (
    <figure className={styles.approval}>
      <p className={styles.asking}>Let “Claude” use your store?</p>
      <p>
        It comes from <strong>claude.ai</strong>, which we recognise.
      </p>
      <p className={styles.store}>
        <strong>Store</strong> Basecamp Audio
      </p>
      <ul>
        {Object.entries(MCP_SCOPES).map(([scope, { label, optIn }]) => {
          const Box = optIn ? IconSquare : IconSquareCheckFilled;
          return (
            <li key={scope}>
              <Box size={20} role="img" aria-label={optIn ? 'Not ticked' : 'Ticked'} />
              {label}
            </li>
          );
        })}
      </ul>
      <figcaption>An example. The real page names your app and your store.</figcaption>
    </figure>
  );
}
