/**
 * @jest-environment node
 */

import { DEFAULT_SOCIAL_PREVIEW } from '../settings';
import { SocialPreviewFieldError, validateSocialPreview } from '../validate';

/** What each bad setting was told, or an empty object when the settings were accepted. */
function refusals(over: Record<string, unknown>): Record<string, string> {
  try {
    validateSocialPreview({ ...DEFAULT_SOCIAL_PREVIEW, ...over });
    return {};
  } catch (error) {
    if (error instanceof SocialPreviewFieldError) return error.fields;
    throw error;
  }
}

describe('validateSocialPreview', () => {
  it('accepts everything on "decide for me", and trims what was typed', () => {
    expect(validateSocialPreview(DEFAULT_SOCIAL_PREVIEW)).toEqual(DEFAULT_SOCIAL_PREVIEW);
    expect(validateSocialPreview({ ...DEFAULT_SOCIAL_PREVIEW, headline: '  Hi  ' }).headline).toBe('Hi');
  });

  it.each([
    ['headline', 'x'.repeat(61), 'Keep the headline to 60 characters or fewer.'],
    ['shareDescription', 'x'.repeat(201), 'Keep the share description to 200 characters or fewer.'],
    ['layout', 'collage', 'The layout is missing or not one we recognize.'],
    ['ground', undefined, 'The background color is missing or not one we recognize.'],
    ['image', 'javascript:alert(1)', 'Use an uploaded image or an https:// link.'],
    ['logo', '//evil.example/logo.png', 'Use an uploaded image or an https:// link.'],
    ['productIds', ['not-an-id'], 'The product choice is missing or not one we recognize.'],
    [
      'productIds',
      Array.from({ length: 4 }, (_, i) => `850e8400-e29b-41d4-a716-44665544000${i}`),
      'Choose up to 3 products.',
    ],
  ])('says what is wrong with %s', (field, value, message) => {
    expect(refusals({ [field]: value })).toEqual({ [field]: message });
  });

  it('names every bad setting at once', () => {
    expect(Object.keys(refusals({ headline: 5, uploadedFit: 'stretch' })).sort()).toEqual(['headline', 'uploadedFit']);
  });

  it('refuses uploaded artwork with no artwork', () => {
    expect(refusals({ source: 'uploaded' })).toEqual({ uploadedImage: expect.stringContaining('Upload your artwork') });
    expect(refusals({ source: 'uploaded', uploadedImage: '/api/media/x' })).toEqual({});
  });

  it.each([[null], ['text'], [[]], [7]])('refuses the body %j outright', (body) => {
    expect(() => validateSocialPreview(body)).toThrow(expect.objectContaining({ status: 400 }));
  });
});
