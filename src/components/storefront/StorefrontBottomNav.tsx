import React from 'react';
import type { ActiveNavStyle } from '../../types/domain';
import type { StorefrontPalette, StorefrontViewRoute } from './storefrontTypes';
import { getMobileNavItemPresentation } from './activeNavStyles';
import {
  Bag4Icon,
  ForkKnifeIcon,
  HeartIcon,
  Home2Icon,
  UserCircleIcon,
} from '../icons/SolarIcons';

interface StorefrontBottomNavProps {
  route: StorefrontViewRoute;
  cartCount: number;
  favoritesCount: number;
  cartOpen: boolean;
  isGuestSignedIn: boolean;
  palette: StorefrontPalette;
  activeNavStyle?: ActiveNavStyle;
  onNavigate: (route: StorefrontViewRoute) => void;
  onOpenCart: () => void;
}

export function StorefrontBottomNav({
  route,
  cartCount,
  favoritesCount,
  cartOpen,
  isGuestSignedIn,
  palette,
  activeNavStyle = 'underline_glow',
  onNavigate,
  onOpenCart,
}: StorefrontBottomNavProps) {
  const isHome = !cartOpen && route.kind === 'home';
  const isMenu = !cartOpen && (route.kind === 'catalog' || route.kind === 'product');
  const isFav = !cartOpen && route.kind === 'favorites';
  const isProfile =
    !cartOpen &&
    (route.kind === 'profile' ||
      ((route.kind === 'promos' || route.kind === 'page') && Boolean(route.fromProfile)));

  const items: {
    key: string;
    label: string;
    active: boolean;
    badge?: number;
    dot?: boolean;
    icon: React.ReactNode;
    onClick: () => void;
  }[] = [
    {
      key: 'home',
      label: 'Главная',
      active: isHome,
      icon: <Home2Icon size={20} />,
      onClick: () => onNavigate({ kind: 'home' }),
    },
    {
      key: 'menu',
      label: 'Меню',
      active: isMenu,
      icon: <ForkKnifeIcon size={20} />,
      onClick: () => onNavigate({ kind: 'catalog' }),
    },
    {
      key: 'favorites',
      label: 'Избранное',
      active: isFav,
      badge: favoritesCount > 0 ? favoritesCount : undefined,
      icon: <HeartIcon size={20} />,
      onClick: () => onNavigate({ kind: 'favorites' }),
    },
    {
      key: 'cart',
      label: 'Корзина',
      active: cartOpen,
      badge: cartCount > 0 ? cartCount : undefined,
      icon: <Bag4Icon size={20} />,
      onClick: onOpenCart,
    },
    {
      key: 'profile',
      label: 'Профиль',
      active: isProfile,
      dot: isGuestSignedIn,
      icon: <UserCircleIcon size={20} />,
      onClick: () => onNavigate({ kind: 'profile' }),
    },
  ];

  return (
    <nav
      aria-label="Нижняя навигация витрины"
      className="fixed inset-x-0 bottom-0 z-40 hidden max-md:flex items-stretch justify-around px-1 backdrop-blur-xl"
      style={{
        backgroundColor: `color-mix(in srgb, ${palette.navBg || palette.surface} 95%, transparent)`,
        borderTop: `1px solid ${palette.border}`,
        paddingBottom: 'max(4px, env(safe-area-inset-bottom))',
      }}
    >
      {items.map((item) => {
        const pres = getMobileNavItemPresentation(activeNavStyle, item.active, palette);
        return (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            aria-current={item.active ? 'page' : undefined}
            className="relative flex min-h-[54px] flex-1 flex-col items-center justify-center gap-0.5 pt-1 transition-all active:scale-95"
            style={pres.buttonStyle}
          >
            {/* Top rail indicator */}
            {pres.topRail && (
              <span
                aria-hidden="true"
                className="absolute top-0 h-[2.5px] w-7 rounded-full transition-all duration-200"
                style={{
                  backgroundColor: palette.accent,
                  boxShadow:
                    activeNavStyle === 'underline_glow'
                      ? `0 2px 8px color-mix(in srgb, ${palette.accent} 60%, transparent)`
                      : 'none',
                }}
              />
            )}

            {/* Icon container */}
            <span
              className="relative flex h-7 w-11 items-center justify-center rounded-full transition-all duration-200"
              style={{
                ...pres.iconWrapStyle,
                color: pres.iconColor,
              }}
            >
              {pres.leftBar && (
                <span
                  aria-hidden="true"
                  className="absolute left-1 top-1/2 h-3.5 w-[2.5px] -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: palette.accent }}
                />
              )}
              {item.icon}
              {item.badge !== undefined && (
                <span
                  className="font-mono-tabular absolute right-0.5 top-0 flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-1 text-[9px] font-bold shadow-xs"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {item.badge}
                </span>
              )}
              {item.dot && !item.badge && (
                <span
                  className="absolute right-2 top-0.5 h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: palette.success }}
                />
              )}
            </span>

            <span
              className="text-[10px] leading-tight transition-colors"
              style={{ fontWeight: pres.labelWeight }}
            >
              {item.label}
            </span>

            {pres.bottomDot && (
              <span
                aria-hidden="true"
                className="mt-0.5 h-1 w-1 rounded-full"
                style={{ backgroundColor: palette.accent }}
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}
