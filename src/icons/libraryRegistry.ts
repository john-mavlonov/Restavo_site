import type {
  IconAreaId,
  IconLibraryDefinition,
  IconLibraryId,
  IconSectionId,
  IconStyleId,
  IconSystemConfig,
} from '../types/icons';

export const ICON_LIBRARY_IDS: IconLibraryId[] = [
  'solar',
  'ph',
  'tabler',
  'lucide',
  'ri',
  'material-symbols',
  'mingcute',
  'iconoir',
];

export const ICON_LIBRARIES: Record<IconLibraryId, IconLibraryDefinition> = {
  solar: {
    id: 'solar',
    name: 'Solar Icons',
    shortName: 'Solar',
    description: 'Выразительные скруглённые иконки с 6 полноценными стилями — от тонкого Linear до Duotone.',
    prefix: 'solar',
    license: 'CC BY 4.0',
    licenseNote: 'Требует указания авторства (480 Design) в коммерческих проектах.',
    website: 'https://www.figma.com/community/file/1166831539721848736',
    totalIcons: 10401,
    defaultStyle: 'linear',
    fallbackStyle: 'outline',
    supportsStrokeWidth: true,
    supportsDuotone: true,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'linear', label: 'Linear', description: 'Чистый тонкий контур', supportsStrokeWidth: true },
      { id: 'outline', label: 'Outline', description: 'Геометрический контур', supportsStrokeWidth: false },
      { id: 'bold', label: 'Bold', description: 'Плотная заливка', supportsStrokeWidth: false, isFilled: true },
      { id: 'bold-duotone', label: 'Bold Duotone', description: 'Двухслойная заливка', supportsStrokeWidth: false, isDuotone: true, isFilled: true },
      { id: 'line-duotone', label: 'Line Duotone', description: 'Контур + полупрозрачный слой', supportsStrokeWidth: true, isDuotone: true },
      { id: 'broken', label: 'Broken', description: 'Контур с акцентным разрывом', supportsStrokeWidth: true },
    ],
  },
  ph: {
    id: 'ph',
    name: 'Phosphor Icons',
    shortName: 'Phosphor',
    description: 'Гибкая система из 6 весов с идеальной оптической геометрией для современных SaaS и мобильных приложений.',
    prefix: 'ph',
    license: 'MIT',
    licenseNote: 'Свободное коммерческое использование без ограничений.',
    website: 'https://phosphoricons.com',
    totalIcons: 9161,
    defaultStyle: 'regular',
    fallbackStyle: 'regular',
    supportsStrokeWidth: false,
    supportsDuotone: true,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'thin', label: 'Thin', description: 'Ультратонкий штрих', supportsStrokeWidth: false },
      { id: 'light', label: 'Light', description: 'Лёгкий деликатный контур', supportsStrokeWidth: false },
      { id: 'regular', label: 'Regular', description: 'Сбалансированный стандарт', supportsStrokeWidth: false },
      { id: 'bold', label: 'Bold', description: 'Усиленный выразительный штрих', supportsStrokeWidth: false },
      { id: 'fill', label: 'Fill', description: 'Сплошная заливка', supportsStrokeWidth: false, isFilled: true },
      { id: 'duotone', label: 'Duotone', description: 'Контур + мягкий акцентный слой', supportsStrokeWidth: false, isDuotone: true },
    ],
  },
  tabler: {
    id: 'tabler',
    name: 'Tabler Icons',
    shortName: 'Tabler',
    description: 'Чёткие инженерные иконки на 24px сетке с регулируемой толщиной линии и заливкой.',
    prefix: 'tabler',
    license: 'MIT',
    licenseNote: 'Свободное коммерческое использование.',
    website: 'https://tabler.io/icons',
    totalIcons: 6947,
    defaultStyle: 'outline',
    fallbackStyle: 'outline',
    supportsStrokeWidth: true,
    supportsDuotone: false,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'outline', label: 'Outline', description: 'Штриховой стиль с настройкой толщины', supportsStrokeWidth: true },
      { id: 'filled', label: 'Filled', description: 'Заполненные силуэты', supportsStrokeWidth: false, isFilled: true },
    ],
  },
  lucide: {
    id: 'lucide',
    name: 'Lucide Icons',
    shortName: 'Lucide',
    description: 'Минималистичный стандарт для SaaS-интерфейсов с идеально ровным настраиваемым штрихом.',
    prefix: 'lucide',
    license: 'ISC',
    licenseNote: 'Свободное коммерческое использование.',
    website: 'https://lucide.dev',
    totalIcons: 2260,
    defaultStyle: 'outline',
    fallbackStyle: 'outline',
    supportsStrokeWidth: true,
    supportsDuotone: false,
    supportsFill: false,
    available: true,
    styles: [
      { id: 'outline', label: 'Outline', description: 'Единый чистый контур', supportsStrokeWidth: true },
    ],
  },
  ri: {
    id: 'ri',
    name: 'Remix Icons',
    shortName: 'Remix',
    description: 'Нейтральные универсальные иконки для веба и доставки еды в парах Line и Fill.',
    prefix: 'ri',
    license: 'Apache-2.0',
    licenseNote: 'Свободное коммерческое использование по Apache 2.0.',
    website: 'https://remixicon.com',
    totalIcons: 3229,
    defaultStyle: 'line',
    fallbackStyle: 'line',
    supportsStrokeWidth: false,
    supportsDuotone: false,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'line', label: 'Line', description: 'Чёткие линейные иконки', supportsStrokeWidth: false },
      { id: 'fill', label: 'Fill', description: 'Плотная заливка', supportsStrokeWidth: false, isFilled: true },
    ],
  },
  'material-symbols': {
    id: 'material-symbols',
    name: 'Material Symbols',
    shortName: 'Material',
    description: 'Официальная система Google Material 3 в вариантах Outlined, Rounded и Sharp.',
    prefix: 'material-symbols',
    license: 'Apache-2.0',
    licenseNote: 'Свободное коммерческое использование по Apache 2.0.',
    website: 'https://fonts.google.com/icons',
    totalIcons: 16520,
    defaultStyle: 'rounded',
    fallbackStyle: 'outlined',
    supportsStrokeWidth: false,
    supportsDuotone: false,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'outlined', label: 'Outlined', description: 'Классический контур Material', supportsStrokeWidth: false },
      { id: 'rounded', label: 'Rounded', description: 'Смягчённые скруглённые углы', supportsStrokeWidth: false },
      { id: 'sharp', label: 'Sharp', description: 'Строгие острые углы', supportsStrokeWidth: false },
    ],
  },
  mingcute: {
    id: 'mingcute',
    name: 'MingCute Icons',
    shortName: 'MingCute',
    description: 'Дружелюбные мягкие иконки с характером — отлично подходят для мобильных витрин доставки.',
    prefix: 'mingcute',
    license: 'Apache-2.0',
    licenseNote: 'Свободное коммерческое использование по Apache 2.0.',
    website: 'https://www.mingcute.com',
    totalIcons: 4542,
    defaultStyle: 'line',
    fallbackStyle: 'line',
    supportsStrokeWidth: false,
    supportsDuotone: false,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'line', label: 'Line', description: 'Мягкий контур', supportsStrokeWidth: false },
      { id: 'fill', label: 'Fill', description: 'Сочная заливка', supportsStrokeWidth: false, isFilled: true },
    ],
  },
  iconoir: {
    id: 'iconoir',
    name: 'Iconoir',
    shortName: 'Iconoir',
    description: 'Эстетичные европейские векторные иконки с тонкой графикой и поддержкой толщины линии.',
    prefix: 'iconoir',
    license: 'MIT',
    licenseNote: 'Свободное коммерческое использование.',
    website: 'https://iconoir.com',
    totalIcons: 1682,
    defaultStyle: 'regular',
    fallbackStyle: 'regular',
    supportsStrokeWidth: true,
    supportsDuotone: false,
    supportsFill: true,
    available: true,
    styles: [
      { id: 'regular', label: 'Regular', description: 'Элегантный контур', supportsStrokeWidth: true },
      { id: 'solid', label: 'Solid', description: 'Сплошная заливка', supportsStrokeWidth: false, isFilled: true },
    ],
  },
};

export const ICON_AREAS_META: {
  id: IconAreaId;
  label: string;
  description: string;
  activeInApp: boolean;
}[] = [
  {
    id: 'storefront',
    label: 'Клиентский сайт',
    description: 'Публичная витрина доставки, каталог, корзина и личный профиль гостя.',
    activeInApp: true,
  },
  {
    id: 'admin',
    label: 'Административная панель',
    description: 'Рабочее место владельца, операторов, KDS, курьеров и суперадмина.',
    activeInApp: true,
  },
  {
    id: 'telegramMiniApp',
    label: 'Telegram Mini App',
    description: 'Архитектурный профиль для будущего Mini App через публичный API бандл.',
    activeInApp: false,
  },
  {
    id: 'mobileApp',
    label: 'Мобильное приложение',
    description: 'Архитектурный профиль для iOS / Android клиентов платформы RESTAVO.',
    activeInApp: false,
  },
];

export const ICON_SECTIONS_META: {
  id: IconSectionId;
  area: IconAreaId;
  label: string;
  description: string;
}[] = [
  { id: 'header', area: 'storefront', label: 'Шапка сайта', description: 'Поиск, переключение темы, десктопная навигация и корзина.' },
  { id: 'bottomNav', area: 'storefront', label: 'Нижняя навигация', description: 'Мобильная панель вкладок (Главная, Каталог, Акции, Корзина, Профиль).' },
  { id: 'catalog', area: 'storefront', label: 'Каталог и фильтры', description: 'Поиск блюд, сортировка, категории и бейджи.' },
  { id: 'productCard', area: 'storefront', label: 'Карточки товаров', description: 'Кнопки добавления, модификаторы, лайки и состав.' },
  { id: 'cart', area: 'storefront', label: 'Корзина', description: 'Счётчики количества, очистка, промокоды и допродажи.' },
  { id: 'checkout', area: 'storefront', label: 'Оформление заказа', description: 'Доставка/самовывоз, карта, адрес, время и способы оплаты.' },
  { id: 'profile', area: 'storefront', label: 'Личный кабинет и профиль', description: 'Бонусы, статусы, настройки профиля и выход.' },
  { id: 'orders', area: 'storefront', label: 'История заказов', description: 'Трекинг статусов, повтор заказа и чеки.' },
  { id: 'favorites', area: 'storefront', label: 'Избранное', description: 'Сохранённые блюда и быстрый возврат.' },
  { id: 'footer', area: 'storefront', label: 'Подвал сайта', description: 'Контакты, график работы и информационные ссылки.' },
  { id: 'modals', area: 'storefront', label: 'Модальные окна', description: 'Закрытие, выбор адреса, детали блюда и подтверждения.' },
  { id: 'forms', area: 'storefront', label: 'Поля и формы', description: 'Иконки внутри инпутов, селектов и валидации.' },
  { id: 'notifications', area: 'storefront', label: 'Уведомления и статусы', description: 'Успех, предупреждение, ошибка и подсказки.' },
  { id: 'adminNav', area: 'admin', label: 'Навигация админки', description: 'Боковое меню и верхняя панель администратора.' },
  { id: 'adminTools', area: 'admin', label: 'Инструменты админки', description: 'KDS, курьер, аналитика, интеграции, бэкапы и редакторы.' },
];

export const DEFAULT_ICON_SYSTEM_CONFIG: IconSystemConfig = {
  schemaVersion: 1,
  configVersion: 1,
  updatedAt: new Date(0).toISOString(),
  updatedBy: 'Система (по умолчанию)',
  global: {
    library: 'solar',
    style: 'linear',
    fallbackLibrary: 'lucide',
    sizes: {
      xs: 14,
      sm: 16,
      md: 20,
      lg: 24,
      xl: 28,
    },
    strokeWidth: 1.75,
    opacity: 1,
    color: {
      mode: 'inherit',
      token: 'currentColor',
      customColor: '#18181B',
    },
  },
  areas: {
    storefront: { inherit: true },
    admin: { inherit: true },
    telegramMiniApp: { inherit: true },
    mobileApp: { inherit: true },
  },
  sections: {},
  overrides: {},
};

/**
 * Resolves a base icon stem + library + style into candidate Iconify names (in priority order).
 * Handles each library's exact naming convention so alternative styles fall back cleanly.
 */
export function buildStyleCandidates(
  library: IconLibraryId,
  baseStem: string,
  style: IconStyleId,
): string[] {
  const clean = baseStem.trim();
  if (!clean) return [];

  switch (library) {
    case 'solar': {
      const styleOrder: IconStyleId[] = [
        style,
        'linear',
        'outline',
        'line-duotone',
        'bold',
        'bold-duotone',
        'broken',
      ];
      return Array.from(new Set(styleOrder)).map((st) => `${clean}-${st}`);
    }
    case 'ph': {
      const toName = (st: IconStyleId) => (st === 'regular' ? clean : `${clean}-${st}`);
      const styleOrder: IconStyleId[] = [style, 'regular', 'light', 'bold', 'fill', 'duotone', 'thin'];
      return Array.from(new Set(styleOrder)).map(toName);
    }
    case 'tabler': {
      if (style === 'filled') return [`${clean}-filled`, clean];
      return [clean, `${clean}-filled`];
    }
    case 'lucide': {
      return [clean];
    }
    case 'ri': {
      if (style === 'fill') return [`${clean}-fill`, `${clean}-line`, clean];
      return [`${clean}-line`, `${clean}-fill`, clean];
    }
    case 'material-symbols': {
      if (style === 'rounded') {
        return [`${clean}-outline-rounded`, `${clean}-rounded`, `${clean}-outline`, clean];
      }
      if (style === 'sharp') {
        return [`${clean}-outline-sharp`, `${clean}-sharp`, `${clean}-outline`, clean];
      }
      return [`${clean}-outline`, `${clean}-outline-rounded`, clean];
    }
    case 'mingcute': {
      if (style === 'fill') return [`${clean}-fill`, `${clean}-line`, clean];
      return [`${clean}-line`, `${clean}-fill`, clean];
    }
    case 'iconoir': {
      if (style === 'solid') return [`${clean}-solid`, clean];
      return [clean, `${clean}-solid`];
    }
    default:
      return [clean];
  }
}

export function getStyleOption(library: IconLibraryId, style: IconStyleId) {
  const def = ICON_LIBRARIES[library];
  return def.styles.find((s) => s.id === style) ?? def.styles[0];
}

export function isStrokeWidthSupported(library: IconLibraryId, style: IconStyleId): boolean {
  const opt = getStyleOption(library, style);
  return Boolean(opt?.supportsStrokeWidth);
}
