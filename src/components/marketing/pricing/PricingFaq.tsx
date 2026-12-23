import * as React from 'react';
import styles from './PricingFaq.module.css';

interface Item {
  question: string;
  answer: string;
}

/**
 * Copy deck §4.4.
 *
 * The refund question stays even though the answer is short: "buyers read the absence". Keep the
 * answer in step with `refunds` in `data/legal.ts`.
 */
const ITEMS: readonly Item[] = [
  {
    question: 'Is the $1 a trial or a discount?',
    answer:
      'A discount. You’re on the real product with a real card on file from day one, at $1 for three months. Nothing is limited, nothing unlocks later.',
  },
  {
    question: 'What happens after three months?',
    answer: 'You’re charged $19.99 a month. Same product, same features, no tiers.',
  },
  {
    question: 'Do you take a percentage of my sales?',
    answer: 'No. Never. $19.99 is the entire amount we charge.',
  },
  {
    question: 'What do I still pay for?',
    answer:
      'Stripe’s processing rate, direct to Stripe. Your ShipStation subscription, direct to ShipStation. That’s it.',
  },
  {
    question: 'Can I cancel during the $1 period?',
    answer: 'Yes, in your admin, and you won’t be charged the $19.99. You’ll owe the $1.',
  },
  {
    question: 'Is there an annual plan?',
    answer: 'No. Monthly only. We’d rather earn it twelve times than lock you in once.',
  },
  {
    question: 'Will the price go up?',
    answer:
      'If it ever does, existing accounts keep the price they signed up at. Writing that here is the point of writing it here.',
  },
  {
    question: 'Do you offer refunds?',
    answer:
      'By request. Ask us and we’ll look at it. You can cancel in your admin at any time, and cancelling inside the $1 period means the $19.99 is never charged.',
  },
];

/**
 * The pricing page FAQ. Native `<details>` so every question is keyboard
 * operable without JavaScript.
 *
 * @returns The pricing FAQ section.
 */
export function PricingFaq(): React.JSX.Element {
  return (
    <section className={styles.root} id="faq">
      <div className={styles.inner}>
        <h2 className={styles.heading}>Before you enter a card.</h2>
      

        <div className={styles.list}>
          {ITEMS.map((item) => (
            <details key={item.question} className={styles.item} name="pricing-faq">
              <summary className={styles.summary}>
                <span className={styles.question}>{item.question}</span>
                <span className={styles.chevron} aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false">
                    <path
                      d="M4 6.5 8 10.5 12 6.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </summary>
              <p className={styles.answer}>{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export default PricingFaq;
