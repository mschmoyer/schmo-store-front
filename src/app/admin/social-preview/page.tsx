import type { Metadata } from 'next';

import { SocialPreviewScreen } from '@/components/admin/social-preview';

export const metadata: Metadata = { title: 'Link preview' };

/**
 * `/admin/social-preview`: the card shown when a store's link is shared.
 *
 * @returns The page.
 */
export default function SocialPreviewPage(): React.ReactElement {
  return <SocialPreviewScreen />;
}
