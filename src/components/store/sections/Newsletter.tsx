import { str } from '@/app/store/_lib/settings';

import { NewsletterForm } from './NewsletterForm';
import { SectionBand, SectionTitle } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Sections.module.css';

/**
 * The newsletter band.
 * @param props - {@link SectionProps}
 * @returns An email capture band
 */
export function Newsletter({ section, ctx }: SectionProps) {
  const { settings } = section;

  return (
    <SectionBand section={section} ctx={ctx} tone="sunken">
      <div className={styles.newsletter}>
        <SectionTitle settings={settings} heading={str(settings, 'heading', 'Get restock alerts')} align="center" />
        {str(settings, 'body') ? <p>{str(settings, 'body')}</p> : null}
        <NewsletterForm
          buttonLabel={str(settings, 'buttonLabel', 'Subscribe')}
          placeholder={str(settings, 'placeholder', 'you@example.com')}
          consentText={str(settings, 'consentText', 'Unsubscribe any time.')}
        />
      </div>
    </SectionBand>
  );
}
