export type IconLibraryId =
  | 'solar'
  | 'ph'
  | 'tabler'
  | 'lucide'
  | 'ri'
  | 'material-symbols'
  | 'mingcute'
  | 'iconoir';

export type IconStyleId =
  | 'linear'
  | 'outline'
  | 'bold'
  | 'bold-duotone'
  | 'line-duotone'
  | 'broken'
  | 'thin'
  | 'light'
  | 'regular'
  | 'fill'
  | 'duotone'
  | 'filled'
  | 'outlined'
  | 'rounded'
  | 'sharp'
  | 'line'
  | 'solid';

export type IconAreaId = 'storefront' | 'admin' | 'telegramMiniApp' | 'mobileApp';

export type IconSectionId =
  | 'header'
  | 'bottomNav'
  | 'mobileMenu'
  | 'catalog'
  | 'productCard'
  | 'cart'
  | 'checkout'
  | 'profile'
  | 'orders'
  | 'favorites'
  | 'footer'
  | 'modals'
  | 'forms'
  | 'notifications'
  | 'adminNav'
  | 'adminTools';

export type IconSizeToken = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type IconColorMode = 'inherit' | 'token' | 'custom';
export type IconColorToken =
  | 'currentColor'
  | 'heading'
  | 'text'
  | 'muted'
  | 'accent'
  | 'success'
  | 'warning'
  | 'error';

export type IconSemanticId =
  | 'home'
  | 'menu'
  | 'shop'
  | 'cart'
  | 'bag'
  | 'cartAdd'
  | 'cartRemove'
  | 'profile'
  | 'favorites'
  | 'search'
  | 'settings'
  | 'edit'
  | 'delete'
  | 'save'
  | 'copy'
  | 'close'
  | 'closeMark'
  | 'check'
  | 'checkDouble'
  | 'checkUnread'
  | 'warning'
  | 'error'
  | 'info'
  | 'delivery'
  | 'pickup'
  | 'location'
  | 'locationPin'
  | 'map'
  | 'routing'
  | 'phone'
  | 'email'
  | 'orders'
  | 'payment'
  | 'wallet'
  | 'discount'
  | 'coupon'
  | 'tag'
  | 'gift'
  | 'notification'
  | 'logout'
  | 'login'
  | 'calendar'
  | 'clock'
  | 'alarm'
  | 'filter'
  | 'sort'
  | 'upload'
  | 'download'
  | 'image'
  | 'product'
  | 'category'
  | 'analytics'
  | 'dashboard'
  | 'users'
  | 'support'
  | 'ai'
  | 'refresh'
  | 'restart'
  | 'arrowLeft'
  | 'arrowRight'
  | 'arrowUp'
  | 'arrowDown'
  | 'chevronDown'
  | 'chevronUp'
  | 'chevronLeft'
  | 'chevronRight'
  | 'loader'
  | 'sun'
  | 'moon'
  | 'shield'
  | 'shieldKey'
  | 'lock'
  | 'key'
  | 'crown'
  | 'star'
  | 'fire'
  | 'award'
  | 'verified'
  | 'history'
  | 'send'
  | 'globe'
  | 'plug'
  | 'link'
  | 'print'
  | 'code'
  | 'server'
  | 'palette'
  | 'bolt'
  | 'layers'
  | 'volumeOn'
  | 'volumeOff'
  | 'eye'
  | 'eyeOff'
  | 'plus'
  | 'minus'
  | 'plusCircle'
  | 'minusCircle'
  | 'play'
  | 'pause'
  | 'maximize'
  | 'minimize'
  | 'smartphone'
  | 'monitor'
  | 'externalLink'
  | 'database'
  | 'wifiOff'
  | 'chef'
  | 'plate'
  | 'utensils'
  | 'receipt'
  | 'document'
  | 'chat'
  | 'cupStar';

export interface IconStyleOption {
  id: IconStyleId;
  label: string;
  description: string;
  supportsStrokeWidth: boolean;
  isDuotone?: boolean;
  isFilled?: boolean;
}

export interface IconLibraryDefinition {
  id: IconLibraryId;
  name: string;
  shortName: string;
  description: string;
  prefix: IconLibraryId;
  license: string;
  licenseNote: string;
  website: string;
  totalIcons: number;
  defaultStyle: IconStyleId;
  fallbackStyle: IconStyleId;
  styles: IconStyleOption[];
  supportsStrokeWidth: boolean;
  supportsDuotone: boolean;
  supportsFill: boolean;
  available: boolean;
}

export interface IconSizeScale {
  xs: number;
  sm: number;
  md: number;
  lg: number;
  xl: number;
}

export interface IconColorConfig {
  mode: IconColorMode;
  token: IconColorToken;
  customColor: string;
}

export interface IconScopeOverride {
  inherit: boolean;
  library?: IconLibraryId;
  style?: IconStyleId;
  strokeWidth?: number;
  opacity?: number;
  color?: IconColorConfig;
}

export interface IconItemOverride {
  source: 'library' | 'custom';
  library?: IconLibraryId;
  style?: IconStyleId;
  /** Exact Iconify icon name without prefix (e.g. "bag-4-linear" or "shopping-cart-fill") */
  iconName?: string;
  /** ID of a custom SVG icon from custom_svg_icons */
  customSvgId?: string;
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  rotate?: 0 | 90 | 180 | 270;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
}

export interface IconSystemConfig {
  schemaVersion: 1;
  configVersion: number;
  updatedAt: string;
  updatedBy?: string;
  global: {
    library: IconLibraryId;
    style: IconStyleId;
    fallbackLibrary: IconLibraryId;
    sizes: IconSizeScale;
    strokeWidth: number;
    opacity: number;
    color: IconColorConfig;
  };
  areas: Partial<Record<IconAreaId, IconScopeOverride>>;
  sections: Partial<Record<IconSectionId, IconScopeOverride>>;
  overrides: Partial<Record<IconSemanticId, IconItemOverride>>;
}

export interface SanitizedSvgNode {
  tag: 'path' | 'circle' | 'rect' | 'line' | 'polyline' | 'polygon' | 'ellipse' | 'g';
  attrs: Record<string, string>;
  children?: SanitizedSvgNode[];
}

export interface SanitizedSvgData {
  viewBox: string;
  width: number;
  height: number;
  nodes: SanitizedSvgNode[];
}

export interface CustomSvgIconRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  adaptColor: boolean;
  svgData: SanitizedSvgData;
  rawSanitizedSvg: string;
  byteSize: number;
  createdAt: string;
  updatedAt: string;
}

export interface IconBundleEntry {
  source: 'library' | 'custom' | 'fallback';
  /** Full Iconify key e.g. "solar:home-2-linear" or "custom:my-logo" or "fallback:home" */
  resolvedKey: string;
  library?: IconLibraryId;
  style?: IconStyleId;
  svgData: SanitizedSvgData;
  supportsStrokeWidth: boolean;
  isDuotone?: boolean;
  appliedLevel:
    | 'override'
    | 'section'
    | 'area'
    | 'global'
    | 'altStyle'
    | 'fallbackLibrary'
    | 'builtinFallback';
  /** Effective per-icon visual overrides if any */
  overrideStyle?: {
    color?: string;
    strokeWidth?: number;
    opacity?: number;
    rotate?: 0 | 90 | 180 | 270;
    flipHorizontal?: boolean;
    flipVertical?: boolean;
  };
}

export interface IconBundleResponse {
  config: IconSystemConfig;
  /** Keyed by `${scopeKey}::${semanticId}` where scopeKey is `${area}:${section}` or `default` */
  resolved: Record<string, IconBundleEntry>;
  /** Direct Iconify keys preloaded for explicit library previews / custom icons */
  directIcons: Record<string, SanitizedSvgData>;
  customIcons: CustomSvgIconRecord[];
}

export interface IconRevisionRecord {
  id: string;
  version: number;
  note: string;
  actorName: string;
  createdAt: string;
  config: IconSystemConfig;
}

export interface IconCatalogSearchItem {
  library: IconLibraryId;
  name: string;
  fullName: string;
  style: IconStyleId;
  svgData: SanitizedSvgData;
}

export interface IconDiagnosticsIssue {
  severity: 'info' | 'warning' | 'error';
  code: string;
  title: string;
  description: string;
  suggestion: string;
  semanticId?: IconSemanticId;
  customSvgId?: string;
}

export interface IconLibraryCoverage {
  library: IconLibraryId;
  name: string;
  available: boolean;
  totalCollectionIcons: number;
  mappedCount: number;
  totalSemanticCount: number;
  coveragePercent: number;
  missingSemanticIds: IconSemanticId[];
}

export interface IconDiagnosticsReport {
  checkedAt: string;
  configVersion: number;
  registeredSemanticCount: number;
  supportedLibrariesCount: number;
  overridesCount: number;
  customSvgCount: number;
  missingMappingsCount: number;
  fallbackUsedCount: number;
  unusedCustomSvgIds: string[];
  cacheStatus: {
    loadedLibraries: IconLibraryId[];
    cachedBundleEntries: number;
  };
  libraryCoverage: IconLibraryCoverage[];
  issues: IconDiagnosticsIssue[];
}

export interface IconExportPayload {
  format: 'restavo-icons-v1';
  schemaVersion: 1;
  exportedAt: string;
  config: IconSystemConfig;
  customIcons?: CustomSvgIconRecord[];
}
