/**
 * The one place a `SettingFieldType` becomes a React control.
 *
 * This map is exhaustive over the engine's `SETTING_FIELD_TYPES` — TypeScript
 * enforces that with `Record<SettingFieldType, …>`, and a unit test renders
 * every entry — so a new field type in the engine is a compile error here
 * rather than a blank space in the rail.
 *
 * There is no per-section branch anywhere in the customizer. A section's
 * editing UI is `settingsSchema.map(field => CONTROL[field.type])`, nothing more.
 */

import type { SettingField, SettingFieldType } from '@/lib/storefront-theme';

import { SelectControl, TextControl, TextareaControl, ToggleControl } from './BasicControls';
import { CollectionControl, ProductListControl } from './CatalogControls';
import { ColorControl } from './ColorControl';
import { DateControl } from './DateControl';
import { IconControl } from './IconControl';
import { ImageControl } from './ImageControl';
import { ListControl } from './ListControl';
import { RangeControl } from './RangeControl';
import { RichTextControl } from './RichTextControl';
import { SurfaceSelect, isSurfaceField } from './SurfaceSelect';
import type { SettingControlComponent } from './types';

/** Every control type the customizer can render, keyed by schema field type. */
export const SETTING_CONTROLS: Record<SettingFieldType, SettingControlComponent> = {
  text: TextControl,
  textarea: TextareaControl,
  richtext: RichTextControl,
  image: ImageControl,
  select: SelectControl,
  toggle: ToggleControl,
  range: RangeControl,
  color: ColorControl,
  collection: CollectionControl,
  'product-list': ProductListControl,
  list: ListControl,
  datetime: DateControl,
  icon: IconControl,
};

/**
 * Pick the control for a field.
 * @param field - The field descriptor
 * @returns The control component
 */
export function controlFor(field: SettingField): SettingControlComponent {
  return isSurfaceField(field) ? SurfaceSelect : SETTING_CONTROLS[field.type];
}
