import React, { forwardRef } from 'react';
import { AppIcon, type AppIconProps } from './AppIcon';
import { useIconScope, useIconSystem } from '../../context/IconContext';
import type { IconSemanticId } from '../../types/icons';

type SemanticFacadeProps = Omit<AppIconProps, 'name'>;

function createSemanticIcon(name: IconSemanticId) {
  const Component = forwardRef<SVGSVGElement, SemanticFacadeProps>(function SemanticFacadeIcon(
    props,
    ref,
  ) {
    return <AppIcon ref={ref} name={name} {...props} />;
  });
  Component.displayName = `AppIcon(${name})`;
  return Component;
}

// Centralized semantic icon exports powered by <AppIcon /> and the Admin Icon Studio.
// Switching libraries, styles, colors, or per-icon overrides updates every icon across the app atomically.
export const Home2Icon = createSemanticIcon('home');
export const Shop2Icon = createSemanticIcon('shop');
export const ClipboardListIcon = createSemanticIcon('orders');
export const Chart2Icon = createSemanticIcon('analytics');
export const WalletMoneyIcon = createSemanticIcon('wallet');
export const Palette2Icon = createSemanticIcon('palette');
export const BoltCircleIcon = createSemanticIcon('bolt');
export const SettingsMinimalisticIcon = createSemanticIcon('settings');
export const Server2Icon = createSemanticIcon('server');
export const MoonIcon = createSemanticIcon('moon');
export const Sun2Icon = createSemanticIcon('sun');
export const ShieldCheckIcon = createSemanticIcon('shield');
export const ShieldKeyholeIcon = createSemanticIcon('shieldKey');
export const UsersGroupRoundedIcon = createSemanticIcon('users');
export const DocumentTextIcon = createSemanticIcon('document');
export const MapPointWaveIcon = createSemanticIcon('location');
export const MapPointIcon = createSemanticIcon('locationPin');
export const MapIcon = createSemanticIcon('map');
export const Tuning2Icon = createSemanticIcon('edit');
export const LayersMinimalisticIcon = createSemanticIcon('layers');
export const Bag4Icon = createSemanticIcon('bag');
export const CartLarge2Icon = createSemanticIcon('cart');
export const GiftIcon = createSemanticIcon('gift');
export const TagPriceIcon = createSemanticIcon('tag');
export const TicketSaleIcon = createSemanticIcon('coupon');
export const SaleIcon = createSemanticIcon('discount');
export const VolumeLoudIcon = createSemanticIcon('volumeOn');
export const VolumeCrossIcon = createSemanticIcon('volumeOff');
export const EyeIcon = createSemanticIcon('eye');
export const EyeClosedIcon = createSemanticIcon('eyeOff');
export const AddCircleIcon = createSemanticIcon('plusCircle');
export const MinusCircleIcon = createSemanticIcon('minusCircle');
export const CopyIcon = createSemanticIcon('copy');
export const TrashBinTrashIcon = createSemanticIcon('delete');
export const CheckCircleIcon = createSemanticIcon('check');
export const CloseCircleIcon = createSemanticIcon('close');
export const PrinterIcon = createSemanticIcon('print');
export const CodeSquareIcon = createSemanticIcon('code');
export const KeyMinimalisticIcon = createSemanticIcon('key');
export const LockKeyholeIcon = createSemanticIcon('lock');
export const CrownStarIcon = createSemanticIcon('crown');
export const Widget5Icon = createSemanticIcon('category');
export const BellRingIcon = createSemanticIcon('notification');
export const DownloadMinimalisticIcon = createSemanticIcon('download');
export const UploadMinimalisticIcon = createSemanticIcon('upload');
export const RefreshCircleIcon = createSemanticIcon('refresh');
export const RestartIcon = createSemanticIcon('restart');
export const PauseCircleIcon = createSemanticIcon('pause');
export const PlayCircleIcon = createSemanticIcon('play');
export const FireIcon = createSemanticIcon('fire');
export const StarShineIcon = createSemanticIcon('ai');
export const StarIcon = createSemanticIcon('star');
export const HeartIcon = createSemanticIcon('favorites');
export const UserCircleIcon = createSemanticIcon('profile');
export const Login2Icon = createSemanticIcon('login');
export const Logout2Icon = createSemanticIcon('logout');
export const AltArrowDownIcon = createSemanticIcon('chevronDown');
export const AltArrowRightIcon = createSemanticIcon('chevronRight');
export const AltArrowLeftIcon = createSemanticIcon('chevronLeft');
export const ClockCircleIcon = createSemanticIcon('clock');
export const AlarmIcon = createSemanticIcon('alarm');
export const CalendarIcon = createSemanticIcon('calendar');
export const PhoneCallingRoundedIcon = createSemanticIcon('phone');
export const DeliveryIcon = createSemanticIcon('delivery');
export const Routing2Icon = createSemanticIcon('routing');
export const PlateIcon = createSemanticIcon('plate');
export const ForkKnifeIcon = createSemanticIcon('utensils');
export const ChefHatHeartIcon = createSemanticIcon('chef');
export const Card2Icon = createSemanticIcon('payment');
export const ChatRoundDotsIcon = createSemanticIcon('chat');
export const LetterIcon = createSemanticIcon('email');
export const Smartphone2Icon = createSemanticIcon('smartphone');
export const DangerTriangleIcon = createSemanticIcon('warning');
export const InfoCircleIcon = createSemanticIcon('info');
export const FilterIcon = createSemanticIcon('filter');
export const SortVerticalIcon = createSemanticIcon('sort');
export const MagnifierIcon = createSemanticIcon('search');
export const MedalRibbonStarIcon = createSemanticIcon('award');
export const VerifiedCheckIcon = createSemanticIcon('verified');
export const CheckReadIcon = createSemanticIcon('checkDouble');
export const UnreadIcon = createSemanticIcon('checkUnread');
export const HistoryIcon = createSemanticIcon('history');
export const PointOnMapIcon = createSemanticIcon('locationPin');
export const SendSquareIcon = createSemanticIcon('send');
export const CupStarIcon = createSemanticIcon('cupStar');
export const GlobalIcon = createSemanticIcon('globe');
export const PlugCircleIcon = createSemanticIcon('plug');
export const LinkRoundIcon = createSemanticIcon('link');

interface MinimalMarkProps {
  size?: number | string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Clean unboxed + mark for circular quick-add and quantity stepper buttons (avoids circle-in-circle in Solar).
 * Automatically delegates to <AppIcon name="plus" /> when the admin switches away from Solar or overrides 'plus'.
 */
export function PlusMarkIcon({ size = 16, className, style }: MinimalMarkProps) {
  const { resolveEntry } = useIconSystem();
  const scope = useIconScope();
  const entry = resolveEntry('plus', scope.area, scope.section);
  if (entry.appliedLevel === 'override' || (entry.library && entry.library !== 'solar')) {
    return <AppIcon name="plus" size={size} className={className} style={style} />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Clean unboxed - mark for quantity stepper buttons (delegates to AppIcon on library switch or override). */
export function MinusMarkIcon({ size = 16, className, style }: MinimalMarkProps) {
  const { resolveEntry } = useIconSystem();
  const scope = useIconScope();
  const entry = resolveEntry('minus', scope.area, scope.section);
  if (entry.appliedLevel === 'override' || (entry.library && entry.library !== 'solar')) {
    return <AppIcon name="minus" size={size} className={className} style={style} />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M5 12h14" />
    </svg>
  );
}

/** Clean unboxed × close mark for drawers, modals, and clear buttons (delegates to AppIcon on library switch or override). */
export function CloseMarkIcon({ size = 16, className, style }: MinimalMarkProps) {
  const { resolveEntry } = useIconSystem();
  const scope = useIconScope();
  const entry = resolveEntry('closeMark', scope.area, scope.section);
  if (entry.appliedLevel === 'override' || (entry.library && entry.library !== 'solar')) {
    return <AppIcon name="closeMark" size={size} className={className} style={style} />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/** Crisp brand app icons for the designer footer (Telegram, VK, WhatsApp, Yandex Maps, 2GIS). Untouched by system icon swaps. */
export function TelegramAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#26A5E4" />
      <path
        d="M17.2 7.5 15.1 17.3c-.16.7-.57.87-1.15.54l-3.17-2.34-1.53 1.47c-.17.17-.31.31-.64.31l.23-3.23 5.88-5.31c.26-.23-.06-.35-.4-.13L7.05 13.2l-3.13-.98c-.68-.21-.69-.68.14-1.01l12.23-4.72c.57-.21 1.07.14.91 1.01Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function VkAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="6" fill="#0077FF" />
      <path
        d="M12.6 16.5c-4.7 0-7.4-3.2-7.5-8.5h2.36c.08 3.9 1.8 5.55 3.16 5.89V8h2.22v3.36c1.34-.15 2.75-1.67 3.22-3.36h2.22c-.36 2.08-1.9 3.6-2.99 4.24 1.09.51 2.83 1.85 3.49 4.26h-2.44c-.52-1.64-1.83-2.91-3.56-3.08v3.08h-.58Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function WhatsAppAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#25D366" />
      <path
        d="M16.9 14.3c-.26-.13-1.56-.77-1.8-.86-.24-.09-.42-.13-.6.13-.18.26-.69.86-.84 1.04-.15.18-.31.2-.57.07-.26-.13-1.12-.41-2.13-1.31-.79-.7-1.32-1.57-1.48-1.83-.15-.26-.02-.4.11-.53.12-.12.26-.31.4-.46.13-.15.18-.26.26-.44.09-.18.04-.33-.02-.46-.07-.13-.6-1.44-.82-1.97-.22-.52-.44-.45-.6-.46h-.51c-.18 0-.46.07-.71.33-.24.26-.93.91-.93 2.21 0 1.3.95 2.56 1.08 2.74.13.18 1.87 2.85 4.53 4 .63.27 1.13.44 1.51.56.63.2 1.21.17 1.67.1.51-.08 1.56-.64 1.78-1.25.22-.62.22-1.15.15-1.25-.07-.11-.24-.18-.51-.31Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function YandexMapsAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#FC3F1D" />
      <path
        d="M12 5.5c-2.76 0-5 2.18-5 4.88 0 3.24 4.02 7.5 4.74 8.23a.37.37 0 0 0 .52 0c.72-.73 4.74-4.99 4.74-8.23C17 7.68 14.76 5.5 12 5.5Zm0 6.75a1.88 1.88 0 1 1 0-3.75 1.88 1.88 0 0 1 0 3.75Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function TwoGisAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="6" fill="#2CB53C" />
      <circle cx="12" cy="11.2" r="4.6" stroke="#FFFFFF" strokeWidth="2.1" />
      <circle cx="12" cy="11.2" r="1.5" fill="#FFFFFF" />
      <path d="M8.5 17.3h7" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
