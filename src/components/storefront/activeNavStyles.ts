import type React from 'react';
import type { ActiveNavStyle } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';

export interface DesktopNavItemPresentation {
  containerClassName: string;
  containerStyle: React.CSSProperties;
  buttonStyle: React.CSSProperties;
  iconColor: string;
  indicatorType: 'none' | 'underline_glow' | 'floating_dot' | 'top_rail' | 'left_accent_bar';
}

export interface MobileNavItemPresentation {
  buttonStyle: React.CSSProperties;
  iconWrapStyle: React.CSSProperties;
  iconColor: string;
  labelWeight: number;
  topRail: boolean;
  bottomDot: boolean;
  leftBar: boolean;
}

export function getDesktopNavContainerStyle(
  style: ActiveNavStyle,
  palette: StorefrontPalette,
): { className: string; style: React.CSSProperties } {
  const pillShellStyles: ActiveNavStyle[] = [
    'soft_pill',
    'solid_accent',
    'elevated_card',
    'gradient_badge',
    'outlined_frame',
    'glass_capsule',
    'invert_contrast',
  ];

  if (pillShellStyles.includes(style)) {
    return {
      className: 'hidden items-center gap-1 rounded-full p-1 md:flex',
      style: {
        backgroundColor: palette.surfaceMuted,
        border: `1px solid ${palette.border}`,
      },
    };
  }

  return {
    className: 'hidden items-center gap-1 md:flex',
    style: {
      backgroundColor: 'transparent',
    },
  };
}

export function getDesktopNavItemPresentation(
  style: ActiveNavStyle,
  active: boolean,
  palette: StorefrontPalette,
): DesktopNavItemPresentation {
  const baseText = palette.navText || palette.heading;
  const mutedIcon = palette.muted;

  if (!active) {
    return {
      containerClassName: '',
      containerStyle: {},
      buttonStyle: {
        backgroundColor: 'transparent',
        color: baseText,
        fontWeight: 500,
        border: '1px solid transparent',
        boxShadow: 'none',
      },
      iconColor: mutedIcon,
      indicatorType: 'none',
    };
  }

  switch (style) {
    case 'underline_glow':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: 'transparent',
          color: palette.accent,
          fontWeight: 700,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        indicatorType: 'underline_glow',
      };

    case 'soft_pill':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.navActiveBg || palette.accentSoft,
          color: palette.navActiveText || palette.accent,
          fontWeight: 700,
          border: '1px solid transparent',
        },
        iconColor: palette.navActiveText || palette.accent,
        indicatorType: 'none',
      };

    case 'solid_accent':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.accent,
          color: palette.accentText,
          fontWeight: 700,
          border: `1px solid ${palette.accent}`,
          boxShadow: `0 4px 14px color-mix(in srgb, ${palette.accent} 32%, transparent)`,
        },
        iconColor: palette.accentText,
        indicatorType: 'none',
      };

    case 'floating_dot':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: 'transparent',
          color: palette.heading,
          fontWeight: 700,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        indicatorType: 'floating_dot',
      };

    case 'top_rail':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.accentSoft,
          color: palette.accent,
          fontWeight: 700,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        indicatorType: 'top_rail',
      };

    case 'outlined_frame':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.surface,
          color: palette.accent,
          fontWeight: 700,
          border: `1.5px solid ${palette.accent}`,
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'elevated_card':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.surface,
          color: palette.heading,
          fontWeight: 700,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.isDark
            ? '0 4px 12px rgba(0,0,0,0.4)'
            : '0 3px 10px rgba(15,23,42,0.09)',
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'gradient_badge':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          background: `linear-gradient(135deg, ${palette.accent} 0%, color-mix(in srgb, ${palette.accent} 78%, #000000) 100%)`,
          color: palette.accentText,
          fontWeight: 700,
          border: '1px solid transparent',
          boxShadow: `0 4px 14px color-mix(in srgb, ${palette.accent} 28%, transparent)`,
        },
        iconColor: palette.accentText,
        indicatorType: 'none',
      };

    case 'left_accent_bar':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.accentSoft,
          color: palette.heading,
          fontWeight: 700,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        indicatorType: 'left_accent_bar',
      };

    case 'glass_capsule':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: `color-mix(in srgb, ${palette.surface} 72%, ${palette.accent} 12%)`,
          color: palette.accent,
          fontWeight: 700,
          border: `1px solid color-mix(in srgb, ${palette.accent} 42%, transparent)`,
          backdropFilter: 'blur(12px)',
          boxShadow: `0 2px 10px color-mix(in srgb, ${palette.accent} 14%, transparent)`,
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'double_underline':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: 'transparent',
          color: palette.accent,
          fontWeight: 700,
          border: '1px solid transparent',
          borderBottom: `3px double ${palette.accent}`,
          borderRadius: '0px',
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'bracket_focus':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.accentSoft,
          color: palette.heading,
          fontWeight: 700,
          borderTop: '1px solid transparent',
          borderBottom: '1px solid transparent',
          borderLeft: `2px solid ${palette.accent}`,
          borderRight: `2px solid ${palette.accent}`,
          borderRadius: '6px',
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'soft_glow_halo':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.accentSoft,
          color: palette.accent,
          fontWeight: 700,
          border: `1px solid color-mix(in srgb, ${palette.accent} 30%, transparent)`,
          boxShadow: `0 0 18px color-mix(in srgb, ${palette.accent} 35%, transparent)`,
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'bottom_pill_bar':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: 'transparent',
          color: palette.heading,
          fontWeight: 700,
          border: '1px solid transparent',
          boxShadow: `inset 0 -3px 0 0 ${palette.accent}`,
          borderRadius: '8px',
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };

    case 'invert_contrast':
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: palette.heading,
          color: palette.bg,
          fontWeight: 700,
          border: `1px solid ${palette.heading}`,
        },
        iconColor: palette.bg,
        indicatorType: 'none',
      };

    case 'bold_minimal':
    default:
      return {
        containerClassName: '',
        containerStyle: {},
        buttonStyle: {
          backgroundColor: 'transparent',
          color: palette.accent,
          fontWeight: 800,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        indicatorType: 'none',
      };
  }
}

export function getMobileNavItemPresentation(
  style: ActiveNavStyle,
  active: boolean,
  palette: StorefrontPalette,
): MobileNavItemPresentation {
  if (!active) {
    return {
      buttonStyle: { color: palette.muted },
      iconWrapStyle: { backgroundColor: 'transparent', border: '1px solid transparent' },
      iconColor: palette.muted,
      labelWeight: 500,
      topRail: false,
      bottomDot: false,
      leftBar: false,
    };
  }

  switch (style) {
    case 'solid_accent':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.accent,
          border: `1px solid ${palette.accent}`,
          boxShadow: `0 3px 10px color-mix(in srgb, ${palette.accent} 32%, transparent)`,
        },
        iconColor: palette.accentText,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'gradient_badge':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          background: `linear-gradient(135deg, ${palette.accent} 0%, color-mix(in srgb, ${palette.accent} 78%, #000000) 100%)`,
          border: '1px solid transparent',
          boxShadow: `0 3px 10px color-mix(in srgb, ${palette.accent} 30%, transparent)`,
        },
        iconColor: palette.accentText,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'outlined_frame':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.surface,
          border: `1.5px solid ${palette.accent}`,
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'elevated_card':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: {
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.isDark
            ? '0 3px 10px rgba(0,0,0,0.4)'
            : '0 2px 8px rgba(15,23,42,0.1)',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'floating_dot':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: { backgroundColor: 'transparent', border: '1px solid transparent' },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: true,
        leftBar: false,
      };

    case 'top_rail':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.accentSoft,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: true,
        bottomDot: false,
        leftBar: false,
      };

    case 'left_accent_bar':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: {
          backgroundColor: palette.accentSoft,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: true,
      };

    case 'bold_minimal':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: { backgroundColor: 'transparent', border: '1px solid transparent' },
        iconColor: palette.accent,
        labelWeight: 800,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'soft_pill':
      return {
        buttonStyle: { color: palette.navActiveText || palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.navActiveBg || palette.accentSoft,
          border: '1px solid transparent',
        },
        iconColor: palette.navActiveText || palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'glass_capsule':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: `color-mix(in srgb, ${palette.surface} 70%, ${palette.accent} 16%)`,
          border: `1px solid color-mix(in srgb, ${palette.accent} 45%, transparent)`,
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'double_underline':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: 'transparent',
          border: '1px solid transparent',
          borderBottom: `3px double ${palette.accent}`,
          borderRadius: '2px',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'bracket_focus':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: {
          backgroundColor: palette.accentSoft,
          borderLeft: `2px solid ${palette.accent}`,
          borderRight: `2px solid ${palette.accent}`,
          borderTop: '1px solid transparent',
          borderBottom: '1px solid transparent',
          borderRadius: '6px',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'soft_glow_halo':
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.accentSoft,
          border: `1px solid color-mix(in srgb, ${palette.accent} 32%, transparent)`,
          boxShadow: `0 0 14px color-mix(in srgb, ${palette.accent} 40%, transparent)`,
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'bottom_pill_bar':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: {
          backgroundColor: 'transparent',
          border: '1px solid transparent',
          boxShadow: `inset 0 -3px 0 0 ${palette.accent}`,
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'invert_contrast':
      return {
        buttonStyle: { color: palette.heading },
        iconWrapStyle: {
          backgroundColor: palette.heading,
          border: `1px solid ${palette.heading}`,
        },
        iconColor: palette.bg,
        labelWeight: 700,
        topRail: false,
        bottomDot: false,
        leftBar: false,
      };

    case 'underline_glow':
    default:
      return {
        buttonStyle: { color: palette.accent },
        iconWrapStyle: {
          backgroundColor: palette.accentSoft,
          border: '1px solid transparent',
        },
        iconColor: palette.accent,
        labelWeight: 700,
        topRail: true,
        bottomDot: false,
        leftBar: false,
      };
  }
}
