import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Decision } from '@/components/marketing/legal/Decision';
import { LegalPage, LegalSection, legalPageMeta } from '@/components/marketing/legal/LegalPage';
import { INTRO_MONTHS, INTRO_TOTAL, MONTHLY_PRICE, usd } from '@/components/marketing/data/pricing';
import { BILLING_GRACE_DAYS } from '@/lib/billing/grace';
import { showLegalPages } from '@/components/marketing/data/legal';
import { ROUTES } from '@/components/marketing/data/routes';

export const metadata: Metadata = legalPageMeta({
  title: 'Terms of Service | RebelShops',
  description: 'The terms for running a store on RebelShops: price, billing and cancelling.',
  canonicalUrl: 'https://rebelshops.com/terms',
});

/**
 * `/terms`.
 *
 * Outside brackets this only describes the product and repeats commitments the pricing page already
 * makes, so the two cannot disagree. Everything else is the owner's to decide.
 *
 * @returns The terms of service.
 */
export default function TermsPage() {
  if (!showLegalPages()) notFound();

  const price = usd(MONTHLY_PRICE);
  const intro = usd(INTRO_TOTAL);

  return (
    <LegalPage
      title="Terms of service"
      lede="The terms for running a store on RebelShops: what it is, what it costs and how to leave."
    >
      <LegalSection heading="Who these terms are with">
        <p>
          RebelShops is operated by <Decision name="legalName" />, <Decision name="postalAddress" />.
          Contact us at <Decision name="contactEmail" />.
        </p>
        <p>
          <Decision name="eligibility" />
        </p>
        <p>
          <Decision name="shopperTerms" />
        </p>
      </LegalSection>

      <LegalSection heading="What RebelShops does">
        <p>
          RebelShops turns the catalog in your ShipStation account into an online store, takes
          payments through Stripe and passes orders to ShipStation for fulfillment. You need your own
          ShipStation and Stripe accounts, and those companies’ terms apply to them.
        </p>
      </LegalSection>

      <LegalSection heading="Price and billing">
        <ul>
          <li>
            The standard price is {intro} in total for the first {INTRO_MONTHS} months, then {price} a
            month until you cancel. A coupon can change this, and you see the price before you
            subscribe.
          </li>
          <li>Subscriptions are billed through Stripe.</li>
          <li>We don’t take a percentage of your sales. Stripe’s processing fees are separate.</li>
          <li>If the price goes up, existing accounts keep the price they signed up at.</li>
        </ul>
        <p>
          <Decision name="subscriptionTax" />
        </p>
      </LegalSection>

      <LegalSection heading="Cancelling and refunds">
        <p>
          You can cancel at any time from Billing in your admin. If you cancel during the first{' '}
          {INTRO_MONTHS} months at the standard price, you owe the {intro} and are not charged the{' '}
          {price}.
        </p>
        <p>
          If your subscription ends or a payment fails, your storefront stays online for{' '}
          {BILLING_GRACE_DAYS} more days. After that it goes offline until you pay or subscribe again.
          You can still sign in to your admin.
        </p>
        <p>
          <Decision name="afterCancellation" />
        </p>
        <p>
          <Decision name="refunds" />
        </p>
      </LegalSection>

      <LegalSection heading="Your store and your customers">
        <p>
          RebelShops does not calculate or collect sales tax on your orders.
        </p>
        <p>
          <Decision name="merchantDuties" />
        </p>
      </LegalSection>

      <LegalSection heading="AI tools">
        <p>
          Our AI tools can get things wrong. Check what they write before you publish it. What they
          send to OpenAI is described in our <Link href={ROUTES.privacy}>privacy policy</Link>.
        </p>
      </LegalSection>

      <LegalSection heading="Acceptable use">
        <p>
          <Decision name="acceptableUse" />
        </p>
      </LegalSection>

      <LegalSection heading="Your content">
        <p>
          <Decision name="contentRights" />
        </p>
      </LegalSection>

      <LegalSection heading="Suspending or closing an account">
        <p>
          <Decision name="suspension" />
        </p>
      </LegalSection>

      <LegalSection heading="Warranties and liability">
        <p>
          <Decision name="liability" />
        </p>
      </LegalSection>

      <LegalSection heading="Law and disputes">
        <p>
          <Decision name="governingLaw" />
        </p>
      </LegalSection>

      <LegalSection heading="Changes to these terms">
        <p>
          <Decision name="changeNotice" />
        </p>
      </LegalSection>
    </LegalPage>
  );
}
