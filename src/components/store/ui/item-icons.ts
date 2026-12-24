/**
 * The icons a merchant can put on a list item, shared by the storefront and the editor's picker.
 *
 * A curated set imported by name. The stored value is merchant input, so it is only ever a key into
 * this list: looking it up in the whole Tabler set would ship every icon to every shop.
 *
 * Never remove one: shops using it would silently fall back to the neutral mark.
 */

import type * as React from 'react';
import {
  IconAward,
  IconBabyCarriage,
  IconBolt,
  IconBuildingStore,
  IconBuildingWarehouse,
  IconCalendarEvent,
  IconCertificate,
  IconClock,
  IconCoffee,
  IconCreditCard,
  IconDiamond,
  IconDroplet,
  IconFlame,
  IconGift,
  IconHanger,
  IconHeadset,
  IconHeart,
  IconHeartHandshake,
  IconHome,
  IconLeaf,
  IconLock,
  IconMail,
  IconMapPin,
  IconMessageCircle,
  IconMoodSmile,
  IconPackage,
  IconPackages,
  IconPalette,
  IconPaw,
  IconPercentage,
  IconPhone,
  IconPigMoney,
  IconReceipt,
  IconRecycle,
  IconRocket,
  IconRotateClockwise,
  IconRuler2,
  IconScissors,
  IconSeeding,
  IconShieldCheck,
  IconShoppingBag,
  IconSnowflake,
  IconSparkles,
  IconStar,
  IconSun,
  IconTag,
  IconThumbUp,
  IconTools,
  IconToolsKitchen2,
  IconTruck,
  IconTruckReturn,
  IconUsers,
  IconWallet,
  IconWorld,
} from '@tabler/icons-react';

type IconComponent = React.ComponentType<{ size?: number }>;

/** One icon on offer. */
export interface ItemIcon {
  /** The stored value: a `@tabler/icons-react` export name. */
  name: string;
  /** What the picker calls it. */
  label: string;
  /** Other words a merchant might search for. */
  keywords: string;
  Icon: IconComponent;
}

/** Every icon on offer, in the order the picker shows them. */
export const ITEM_ICONS: readonly ItemIcon[] = [
  { name: 'IconTruck', label: 'Delivery van', keywords: 'shipping dispatch send', Icon: IconTruck },
  { name: 'IconTruckReturn', label: 'Return van', keywords: 'returns send back', Icon: IconTruckReturn },
  { name: 'IconRotateClockwise', label: 'Turn back', keywords: 'returns exchange refund', Icon: IconRotateClockwise },
  { name: 'IconPackage', label: 'Parcel', keywords: 'box order shipping', Icon: IconPackage },
  { name: 'IconPackages', label: 'Parcels', keywords: 'boxes bulk wholesale stock', Icon: IconPackages },
  { name: 'IconRocket', label: 'Rocket', keywords: 'fast launch express', Icon: IconRocket },
  { name: 'IconWorld', label: 'Globe', keywords: 'worldwide international shipping', Icon: IconWorld },
  { name: 'IconMapPin', label: 'Map pin', keywords: 'location address local store', Icon: IconMapPin },
  { name: 'IconBuildingStore', label: 'Shop front', keywords: 'store visit retail', Icon: IconBuildingStore },
  { name: 'IconBuildingWarehouse', label: 'Warehouse', keywords: 'stock storage', Icon: IconBuildingWarehouse },
  { name: 'IconHome', label: 'House', keywords: 'home family', Icon: IconHome },
  { name: 'IconShoppingBag', label: 'Shopping bag', keywords: 'buy order', Icon: IconShoppingBag },
  { name: 'IconShieldCheck', label: 'Shield', keywords: 'guarantee warranty protected safe', Icon: IconShieldCheck },
  { name: 'IconLock', label: 'Padlock', keywords: 'secure privacy checkout', Icon: IconLock },
  { name: 'IconCreditCard', label: 'Card', keywords: 'payment pay', Icon: IconCreditCard },
  { name: 'IconWallet', label: 'Wallet', keywords: 'payment money', Icon: IconWallet },
  { name: 'IconReceipt', label: 'Receipt', keywords: 'invoice order', Icon: IconReceipt },
  { name: 'IconTag', label: 'Price tag', keywords: 'sale price deal', Icon: IconTag },
  { name: 'IconPercentage', label: 'Percent', keywords: 'discount sale offer', Icon: IconPercentage },
  { name: 'IconPigMoney', label: 'Piggy bank', keywords: 'save savings value', Icon: IconPigMoney },
  { name: 'IconGift', label: 'Gift', keywords: 'present wrapping voucher', Icon: IconGift },
  { name: 'IconAward', label: 'Medal', keywords: 'quality winner best', Icon: IconAward },
  { name: 'IconCertificate', label: 'Certificate', keywords: 'authentic certified genuine', Icon: IconCertificate },
  { name: 'IconDiamond', label: 'Diamond', keywords: 'jewellery jewelry premium luxury', Icon: IconDiamond },
  { name: 'IconStar', label: 'Star', keywords: 'rating review favourite', Icon: IconStar },
  { name: 'IconHeart', label: 'Heart', keywords: 'love care favourite', Icon: IconHeart },
  { name: 'IconThumbUp', label: 'Thumbs up', keywords: 'recommend approve', Icon: IconThumbUp },
  { name: 'IconHeartHandshake', label: 'Handshake', keywords: 'partner community trust support', Icon: IconHeartHandshake },
  { name: 'IconSparkles', label: 'Sparkles', keywords: 'new special clean', Icon: IconSparkles },
  { name: 'IconMoodSmile', label: 'Smile', keywords: 'happy friendly', Icon: IconMoodSmile },
  { name: 'IconUsers', label: 'People', keywords: 'team community family', Icon: IconUsers },
  { name: 'IconHeadset', label: 'Headset', keywords: 'support help service', Icon: IconHeadset },
  { name: 'IconPhone', label: 'Phone', keywords: 'call contact', Icon: IconPhone },
  { name: 'IconMail', label: 'Envelope', keywords: 'email contact newsletter', Icon: IconMail },
  { name: 'IconMessageCircle', label: 'Speech bubble', keywords: 'chat message question', Icon: IconMessageCircle },
  { name: 'IconClock', label: 'Clock', keywords: 'time hours fast', Icon: IconClock },
  { name: 'IconCalendarEvent', label: 'Calendar', keywords: 'date booking event', Icon: IconCalendarEvent },
  { name: 'IconLeaf', label: 'Leaf', keywords: 'natural organic vegan eco', Icon: IconLeaf },
  { name: 'IconSeeding', label: 'Seedling', keywords: 'plant grow garden', Icon: IconSeeding },
  { name: 'IconRecycle', label: 'Recycle', keywords: 'sustainable environment eco', Icon: IconRecycle },
  { name: 'IconDroplet', label: 'Drop', keywords: 'water skincare liquid', Icon: IconDroplet },
  { name: 'IconFlame', label: 'Flame', keywords: 'hot spicy popular candle', Icon: IconFlame },
  { name: 'IconSnowflake', label: 'Snowflake', keywords: 'cold frozen chilled winter', Icon: IconSnowflake },
  { name: 'IconSun', label: 'Sun', keywords: 'summer outdoor light', Icon: IconSun },
  { name: 'IconBolt', label: 'Lightning bolt', keywords: 'power energy electric fast', Icon: IconBolt },
  { name: 'IconTools', label: 'Tools', keywords: 'repair hardware workshop service', Icon: IconTools },
  { name: 'IconScissors', label: 'Scissors', keywords: 'handmade tailoring craft hair', Icon: IconScissors },
  { name: 'IconPalette', label: 'Palette', keywords: 'art colour color custom design', Icon: IconPalette },
  { name: 'IconHanger', label: 'Hanger', keywords: 'clothes fashion apparel', Icon: IconHanger },
  { name: 'IconRuler2', label: 'Ruler', keywords: 'size fit measure', Icon: IconRuler2 },
  { name: 'IconCoffee', label: 'Coffee', keywords: 'cafe drink', Icon: IconCoffee },
  { name: 'IconToolsKitchen2', label: 'Fork and knife', keywords: 'food kitchen restaurant', Icon: IconToolsKitchen2 },
  { name: 'IconPaw', label: 'Paw print', keywords: 'pet dog cat animal', Icon: IconPaw },
  { name: 'IconBabyCarriage', label: 'Pram', keywords: 'baby kids children', Icon: IconBabyCarriage },
];

const BY_NAME = new Map(ITEM_ICONS.map((icon) => [icon.name, icon]));

/**
 * Find an icon by its stored name.
 * @param name - The stored value, which may be anything
 * @returns The icon, or undefined when it is not on offer
 */
export function findItemIcon(name: unknown): ItemIcon | undefined {
  return typeof name === 'string' ? BY_NAME.get(name) : undefined;
}

/**
 * The component to draw for a stored name.
 * @param name - The stored value, which may be anything
 * @returns The icon, or a neutral mark for a name that is not on offer
 */
export function itemIcon(name: unknown): IconComponent {
  return findItemIcon(name)?.Icon ?? IconSparkles;
}
