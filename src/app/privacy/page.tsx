import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Decision } from '@/components/marketing/legal/Decision';
import { LegalPage, LegalSection, legalPageMeta } from '@/components/marketing/legal/LegalPage';
import { showLegalPages } from '@/components/marketing/data/legal';
import { ROUTES } from '@/components/marketing/data/routes';

export const metadata: Metadata = legalPageMeta({
  title: 'Privacy Policy | RebelShops',
  description: 'What RebelShops collects from merchants and shoppers, why, and who receives it.',
  canonicalUrl: 'https://rebelshops.com/privacy',
});

/**
 * `/privacy`.
 *
 * Every sentence outside brackets describes what the code does today, and
 * `docs/privacy-data-map.md` names the file behind each one. Change a data flow and this page
 * changes with it.
 *
 * @returns The privacy policy.
 */
export default function PrivacyPage() {
  if (!showLegalPages()) notFound();

  return (
    <LegalPage
      title="Privacy policy"
      lede="What we collect from merchants and shoppers, why, and who receives it."
    >
      <LegalSection heading="Who we are">
        <p>
          RebelShops is operated by <Decision name="legalName" />, <Decision name="postalAddress" />.
          Contact us at <Decision name="contactEmail" />.
        </p>
        <p>
          Merchants use RebelShops to run their own online stores. When you buy from one of those
          stores, that merchant receives your order details and may have a privacy policy of its own.
        </p>
      </LegalSection>

      <LegalSection heading="What we collect from merchants">
        <ul>
          <li>
            <strong>Account details.</strong> Your name, email address and store name. If your
            account has a password, we store a one-way hash of it, not the password.
          </li>
          <li>
            <strong>Google sign-in.</strong> If you sign in with Google, we receive your name, email
            address, whether Google has verified that address, the web address of your profile
            picture and your Google account ID. We use them to create your account and sign you in.
            We don’t receive your Google password, we don’t keep the access tokens Google issues, and
            we don’t ask for access to anything else in your Google account.
          </li>
          <li>
            <strong>Sign-in and security records.</strong> The IP address and browser used to sign
            in, when it happened, and changes to security settings. If you add a passkey,
            authenticator app or backup codes, we store what we need to check them.
          </li>
          <li>
            <strong>ShipStation data.</strong> Your API key or, if you sign in to ShipStation instead,
            the access it gives us. Also the products, stock levels, warehouse details and shipment
            updates we read with it. We never see your ShipStation password.
          </li>
          <li>
            <strong>Store content.</strong> What you add to your store, including pages, posts,
            images, coupons, suppliers and purchase orders.
          </li>
          <li>
            <strong>Billing records.</strong> Your plan, payment status and Stripe reference numbers.
            You enter your card on Stripe’s pages, and we never receive the full card number.
          </li>
          <li>
            <strong>Connected assistants.</strong> If you connect an app such as Claude or ChatGPT,
            we store its name and web address, the stores and permissions you approved, and when it
            was connected and last used. For each thing it does, we record which tool ran, when, for
            which store, how long it took, whether it worked and which order or product it added. That
            record leaves out what you asked and what the app was sent.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="What we collect from shoppers">
        <ul>
          <li>
            <strong>Order details.</strong> Your name, email address, delivery address, phone number,
            what you bought, any coupon used, and what you paid. We save these when you continue to
            payment, so we hold them even if you don’t finish paying.
          </li>
          <li>
            <strong>Payment status.</strong> Whether the payment or a refund went through, and
            the records Stripe sends us about it. Those can include your billing name and address,
            and your card’s brand and last four digits. You enter your card on Stripe’s page, and we
            never receive the full number.
          </li>
          <li>
            <strong>Orders a merchant adds.</strong> When you buy by phone or in person, the merchant
            may add the order to their store. We then hold what they enter, which can include your
            name, contact details and delivery address. If they price an order and never add it, we
            delete it within three days.
          </li>
          <li>
            <strong>Store visits.</strong> The pages and products you view, when you add to the cart
            or start checkout, the site or campaign that sent you, your country, and your device and
            browser type. We link these with random IDs kept in your browser, and with a scrambled
            form of your IP address rather than the address itself.
          </li>
        </ul>
        <p>
          We don’t record store visits when your browser sends a Do Not Track or Global Privacy
          Control signal.
        </p>
      </LegalSection>

      <LegalSection heading="Cookies and browser storage">
        <ul>
          <li>
            <strong>Sign-in.</strong> Keeps merchants signed in for up to 7 days.
          </li>
          <li>
            <strong>Invitation code.</strong> Remembers a RebelShops coupon link for up to 30 days.
          </li>
          <li>
            <strong>Cart, coupon and display settings.</strong> Kept in your browser until you or the
            store clears them.
          </li>
          <li>
            <strong>Visit IDs.</strong> When you visit a store, one random ID that stays until you
            clear your browser storage, and one that lasts until you close the tab. We don’t create
            them when your browser sends a Do Not Track or Global Privacy Control signal.
          </li>
        </ul>
        <p>Our pages load no advertising trackers.</p>
      </LegalSection>

      <LegalSection heading="How we use it">
        <ul>
          <li>To run merchant accounts and stores, and to keep them secure.</li>
          <li>To take payments, and to pass orders on for fulfillment.</li>
          <li>To bill merchants for their subscription.</li>
          <li>To show merchants and ourselves how stores are being used.</li>
          <li>To write store content when a merchant asks our AI tools to.</li>
          <li>To answer an assistant a merchant has connected to their store.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="Who receives it">
        <ul>
          <li>
            <strong>The store you buy from</strong> receives your order details.
          </li>
          <li>
            <strong>Stripe</strong> processes payments. It receives the shopper’s email address, the
            items and the amount, plus whatever is entered on its pages. For merchants, it receives
            your name, email address and store name.
          </li>
          <li>
            <strong>ShipStation</strong> receives the shopper’s name, address, email address, phone
            number and items, so the merchant can ship the order.
          </li>
          <li>
            <strong>Google</strong> handles sign-in for merchants who use it.
          </li>
          <li>
            <strong>OpenAI</strong> receives what a merchant types into our AI tools, with store and
            product details. We don’t add shopper or order records.
          </li>
          <li>
            <strong>The company that runs an assistant a merchant connects</strong>, such as Anthropic
            for Claude or OpenAI for ChatGPT, receives what the merchant asks that assistant for:
            orders, products, stock and reports. It receives a shopper’s first name, last initial and
            tracking numbers. It receives full names, email addresses, phone numbers, delivery
            addresses and order notes only if the merchant allows it. That company handles all of it
            under its own terms.
          </li>
          <li>
            <strong>Resend</strong> delivers our email. It receives the shopper’s name, email
            address, delivery address and order details for order emails, and the merchant’s email
            address, IP address and browser for security alerts.
          </li>
          <li>
            <strong>YouTube</strong> or <strong>Vimeo</strong>, when a shopper presses play on a
            video a store has added from one of them. Nothing is loaded from either before that. Once
            it is, that company receives the shopper’s IP address, browser details and the store’s
            web address, and may set its own cookies.
          </li>
          <li>
            <strong>The host of a linked picture or video.</strong> A store can show pictures and
            video files kept on another website, such as its own. The shopper’s browser loads those
            from there, so that website receives their IP address and browser details.
          </li>
          <li>
            <strong>Vercel</strong> hosts the site and <strong>Neon</strong> hosts the database, so
            the information on this page passes through or is stored with them.
          </li>
        </ul>
        <p>
          <Decision name="saleOfData" />
        </p>
      </LegalSection>

      <LegalSection heading="Where it is handled">
        <p>
          Our application servers are in the United States.{' '}
          <Decision name="internationalTransfers" />
        </p>
      </LegalSection>

      <LegalSection heading="How long we keep it">
        <ul>
          <li>
            <strong>Merchant accounts:</strong> <Decision name="accountRetention" />
          </li>
          <li>
            <strong>Orders and unpaid checkouts:</strong> <Decision name="orderRetention" />
          </li>
          <li>
            <strong>Store visits:</strong> <Decision name="measurementRetention" />
          </li>
          <li>
            <strong>Sign-in and security records:</strong> <Decision name="securityRetention" />
          </li>
          <li>
            <strong>ShipStation API key or sign-in:</strong> deleted from our live database when the
            merchant disconnects ShipStation.
          </li>
          <li>
            <strong>Connected assistants:</strong> a connection ends after 90 days, or as soon as the
            merchant disconnects it. What we stored about it is deleted 90 days after that, and the
            record of each thing it did is deleted after 90 days.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Your choices">
        <p>
          <Decision name="requestHandling" />
        </p>
        <p>
          <Decision name="regionalRights" />
        </p>
      </LegalSection>

      <LegalSection heading="Children">
        <p>
          <Decision name="children" />
        </p>
      </LegalSection>

      <LegalSection heading="Changes to this policy">
        <p>
          <Decision name="changeNotice" />
        </p>
        <p>
          See also our <Link href={ROUTES.terms}>terms of service</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
