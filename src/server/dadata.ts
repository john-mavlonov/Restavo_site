import type { AddressSuggestion } from '../types/domain.ts';
import { getRuntimeIntegrationPublicConfig, getRuntimeIntegrationSecret } from './integrations.ts';

interface LocalStreetSeed {
  street: string;
  city: string;
  defaultHouse: string;
  lat: number;
  lon: number;
  aliases?: string[];
}

// Accurate Saint Petersburg street & suburb coordinates for graceful fallback when DADATA_API_KEY is unset
const LOCAL_SPB_STREETS: LocalStreetSeed[] = [
  // Центр · Невский (Зелёная зона)
  { street: 'Невский пр.', city: 'Санкт-Петербург', defaultHouse: '84', lat: 59.9324, lon: 30.3526, aliases: ['невский проспект'] },
  { street: 'ул. Марата', city: 'Санкт-Петербург', defaultHouse: '24', lat: 59.9273, lon: 30.3532, aliases: ['марата'] },
  { street: 'ул. Рубинштейна', city: 'Санкт-Петербург', defaultHouse: '15', lat: 59.9301, lon: 30.3446, aliases: ['рубинштейна'] },
  { street: 'Литейный пр.', city: 'Санкт-Петербург', defaultHouse: '36', lat: 59.9397, lon: 30.3484, aliases: ['литейный проспект'] },
  { street: 'ул. Восстания', city: 'Санкт-Петербург', defaultHouse: '12', lat: 59.9336, lon: 30.3604, aliases: ['восстания'] },
  { street: 'ул. Маяковского', city: 'Санкт-Петербург', defaultHouse: '18', lat: 59.9369, lon: 30.3547, aliases: ['маяковского'] },
  { street: 'ул. Жуковского', city: 'Санкт-Петербург', defaultHouse: '22', lat: 59.9347, lon: 30.3542, aliases: ['жуковского'] },
  { street: 'Владимирский пр.', city: 'Санкт-Петербург', defaultHouse: '14', lat: 59.9293, lon: 30.3474, aliases: ['владимирский проспект'] },
  { street: 'ул. Гороховая', city: 'Санкт-Петербург', defaultHouse: '32', lat: 59.9296, lon: 30.3208, aliases: ['гороховая'] },
  { street: 'ул. Садовая', city: 'Санкт-Петербург', defaultHouse: '28', lat: 59.9306, lon: 30.3263, aliases: ['садовая'] },
  { street: 'наб. реки Фонтанки', city: 'Санкт-Петербург', defaultHouse: '50', lat: 59.9316, lon: 30.3422, aliases: ['фонтанка', 'фонтанки'] },
  // Центр · Жёлтая зона
  { street: 'Суворовский пр.', city: 'Санкт-Петербург', defaultHouse: '33', lat: 59.9394, lon: 30.3797, aliases: ['суворовский'] },
  { street: 'Лиговский пр.', city: 'Санкт-Петербург', defaultHouse: '74', lat: 59.9219, lon: 30.3563, aliases: ['лиговский'] },
  { street: 'наб. Обводного канала', city: 'Санкт-Петербург', defaultHouse: '118', lat: 59.9089, lon: 30.3127, aliases: ['обводный'] },
  { street: 'Московский пр.', city: 'Санкт-Петербург', defaultHouse: '42', lat: 59.9142, lon: 30.3177, aliases: ['московский проспект'] },
  { street: 'ул. Таврическая', city: 'Санкт-Петербург', defaultHouse: '17', lat: 59.9436, lon: 30.3822, aliases: ['таврическая'] },
  { street: 'ул. Кирочная', city: 'Санкт-Петербург', defaultHouse: '24', lat: 59.9442, lon: 30.3586, aliases: ['кирочная', 'чернышевская'] },
  { street: 'Исаакиевская пл.', city: 'Санкт-Петербург', defaultHouse: '6', lat: 59.9329, lon: 30.3085, aliases: ['исаакиевская', 'адмиралтейская'] },
  // Дальняя зона · Невский
  { street: 'Московский пр.', city: 'Санкт-Петербург', defaultHouse: '118', lat: 59.8925, lon: 30.3189, aliases: ['московские ворота'] },
  { street: 'Бухарестская ул.', city: 'Санкт-Петербург', defaultHouse: '72', lat: 59.8698, lon: 30.3746, aliases: ['бухарестская', 'купчино'] },
  { street: 'пр. Большевиков', city: 'Санкт-Петербург', defaultHouse: '18', lat: 59.9086, lon: 30.4832, aliases: ['большевиков', 'дыбенко'] },
  { street: 'Новочеркасский пр.', city: 'Санкт-Петербург', defaultHouse: '34', lat: 59.9293, lon: 30.4128, aliases: ['новочеркасская', 'охта'] },
  // Петроградская (Зелёная зона)
  { street: 'Большой пр. П.С.', city: 'Санкт-Петербург', defaultHouse: '62', lat: 59.9616, lon: 30.3075, aliases: ['большой проспект п с', 'большой пр пс', 'петроградская'] },
  { street: 'Каменноостровский пр.', city: 'Санкт-Петербург', defaultHouse: '19', lat: 59.9612, lon: 30.3145, aliases: ['каменноостровский'] },
  { street: 'Чкаловский пр.', city: 'Санкт-Петербург', defaultHouse: '12', lat: 59.9604, lon: 30.2921, aliases: ['чкаловский', 'чкаловская'] },
  { street: 'Кронверкский пр.', city: 'Санкт-Петербург', defaultHouse: '47', lat: 59.9554, lon: 30.3125, aliases: ['кронверкский', 'горьковская'] },
  { street: 'ул. Льва Толстого', city: 'Санкт-Петербург', defaultHouse: '9', lat: 59.9667, lon: 30.3137, aliases: ['льва толстого'] },
  { street: 'Малый пр. П.С.', city: 'Санкт-Петербург', defaultHouse: '32', lat: 59.9598, lon: 30.2981, aliases: ['малый проспект п с', 'малый пр пс'] },
  { street: 'Аптекарский пр.', city: 'Санкт-Петербург', defaultHouse: '8', lat: 59.9722, lon: 30.3215, aliases: ['аптекарский'] },
  // Петроградская · Жёлтая зона (Крестовский / Выборгская / Приморский)
  { street: 'Морской пр.', city: 'Санкт-Петербург', defaultHouse: '24', lat: 59.9718, lon: 30.2584, aliases: ['крестовский', 'морской проспект'] },
  { street: 'Большой Сампсониевский пр.', city: 'Санкт-Петербург', defaultHouse: '45', lat: 59.9742, lon: 30.3418, aliases: ['сампсониевский', 'выборгская'] },
  { street: 'Лесной пр.', city: 'Санкт-Петербург', defaultHouse: '37', lat: 59.9794, lon: 30.3492, aliases: ['лесной'] },
  { street: 'ул. Савушкина', city: 'Санкт-Петербург', defaultHouse: '48', lat: 59.9852, lon: 30.2735, aliases: ['савушкина', 'черная речка', 'приморский'] },
  { street: 'Коломяжский пр.', city: 'Санкт-Петербург', defaultHouse: '15', lat: 59.9985, lon: 30.2966, aliases: ['коломяжский', 'пионерская'] },
  // Васильевский остров (Зелёная зона)
  { street: '6-я линия В.О.', city: 'Санкт-Петербург', defaultHouse: '29', lat: 59.9426, lon: 30.2782, aliases: ['6 линия во', '6-я линия', 'василеостровская'] },
  { street: '11-я линия В.О.', city: 'Санкт-Петербург', defaultHouse: '44', lat: 59.9447, lon: 30.2689, aliases: ['11 линия во', '11-я линия'] },
  { street: 'Большой пр. В.О.', city: 'Санкт-Петербург', defaultHouse: '58', lat: 59.9369, lon: 30.2673, aliases: ['большой пр во', 'большой проспект в о'] },
  { street: 'Средний пр. В.О.', city: 'Санкт-Петербург', defaultHouse: '36', lat: 59.9429, lon: 30.2776, aliases: ['средний пр во', 'средний проспект в о'] },
  { street: 'Малый пр. В.О.', city: 'Санкт-Петербург', defaultHouse: '22', lat: 59.9478, lon: 30.2762, aliases: ['малый пр во'] },
  { street: 'ул. Наличная', city: 'Санкт-Петербург', defaultHouse: '36', lat: 59.9445, lon: 30.2335, aliases: ['наличная', 'приморская'] },
  { street: 'ул. Кораблестроителей', city: 'Санкт-Петербург', defaultHouse: '30', lat: 59.9498, lon: 30.2225, aliases: ['кораблестроителей', 'морская набережная'] },
  { street: 'Университетская наб.', city: 'Санкт-Петербург', defaultHouse: '7', lat: 59.9408, lon: 30.2995, aliases: ['университетская'] },
  // Пригороды вне зон (чтобы наглядно тестировать отказ вне полигонов)
  { street: 'бульвар Менделеева', city: 'Мурино', defaultHouse: '7', lat: 60.0521, lon: 30.4408, aliases: ['мурино', 'девяткино'] },
  { street: 'Европейский пр.', city: 'Кудрово', defaultHouse: '14', lat: 59.9087, lon: 30.5174, aliases: ['кудрово'] },
  { street: 'Октябрьский б-р', city: 'Пушкин', defaultHouse: '20', lat: 59.7219, lon: 30.4092, aliases: ['пушкин', 'царское село'] },
  { street: 'Санкт-Петербургский пр.', city: 'Петергоф', defaultHouse: '42', lat: 59.8825, lon: 29.9059, aliases: ['петергоф'] },
];

// Simple in-memory sliding-window rate limiter per IP (60 requests/min)
const rateBuckets = new Map<string, number[]>();

export function checkSuggestRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 60;
  const prev = rateBuckets.get(clientKey) ?? [];
  const fresh = prev.filter((ts) => now - ts < windowMs);
  if (fresh.length >= maxRequests) {
    rateBuckets.set(clientKey, fresh);
    return false;
  }
  fresh.push(now);
  rateBuckets.set(clientKey, fresh);
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (v.every((ts) => now - ts >= windowMs)) rateBuckets.delete(k);
    }
  }
  return true;
}

export function isDaDataConfigured(): boolean {
  const key = getRuntimeIntegrationSecret('dadata', 'apiKey').trim();
  return key.length >= 16 && key !== 'MY_DADATA_API_KEY';
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,/#№()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function suggestAddressesLocal(queryRaw: string, limit = 6): AddressSuggestion[] {
  const trimmed = queryRaw.trim();
  const norm = normalizeQuery(trimmed);
  if (norm.length < 2) {
    // Return top 5 popular streets when user focuses or types 1 char
    return LOCAL_SPB_STREETS.slice(0, Math.min(5, limit)).map((item) => ({
      value: `${item.city}, ${item.street}, д. ${item.defaultHouse}`,
      unrestrictedValue: `${item.city}, ${item.street}, д. ${item.defaultHouse}`,
      city: item.city,
      street: item.street,
      house: item.defaultHouse,
      lat: item.lat,
      lon: item.lon,
      qcGeo: '0',
      source: 'local',
    }));
  }

  // Extract optional house number & flat from user query (e.g. "марата 24 кв 18")
  const houseMatch = trimmed.match(/(?:д\.?\s*|дом\s+|\s)(\d+[а-яА-Яa-zA-Z]?(?:\/\d+)?)/);
  const flatMatch = trimmed.match(/(?:кв\.?\s*|квартира\s+|оф\.?\s*|офис\s+)(\d+[а-яА-Яa-zA-Z]?)/i);
  const queryHouse = houseMatch ? houseMatch[1] : undefined;
  const queryFlat = flatMatch ? flatMatch[1] : undefined;

  const tokens = norm.split(' ').filter((t) => t.length >= 2 && !/^\d+$/.test(t) && t !== 'кв' && t !== 'ул' && t !== 'пр' && t !== 'спб' && t !== 'санкт' && t !== 'петербург');

  const scored = LOCAL_SPB_STREETS.map((seed) => {
    const hay = normalizeQuery(`${seed.city} ${seed.street} ${(seed.aliases ?? []).join(' ')}`);
    let score = 0;
    if (hay.includes(norm)) score += 100;
    if (tokens.length > 0) {
      let matchedTokens = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) {
          matchedTokens += 1;
          score += tok.length * 10;
        }
      }
      if (matchedTokens === 0) score = 0;
    } else if (queryHouse) {
      score = 10;
    }
    return { seed, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ seed }) => {
    const house = queryHouse || seed.defaultHouse;
    // Slightly perturb lat/lon deterministically if user entered a different house number (still within same block ~100m)
    const houseNum = parseInt(house, 10);
    const baseNum = parseInt(seed.defaultHouse, 10);
    const delta = !Number.isNaN(houseNum) && !Number.isNaN(baseNum) ? Math.max(-0.002, Math.min(0.002, (houseNum - baseNum) * 0.00004)) : 0;
    const flatSuffix = queryFlat ? `, кв. ${queryFlat}` : '';
    const value = `${seed.city}, ${seed.street}, д. ${house}${flatSuffix}`;
    return {
      value,
      unrestrictedValue: value,
      city: seed.city,
      street: seed.street,
      house,
      flat: queryFlat,
      lat: Number((seed.lat + delta).toFixed(6)),
      lon: Number((seed.lon + delta * 0.6).toFixed(6)),
      qcGeo: '0',
      source: 'local',
    };
  });
}

interface DaDataRawSuggestion {
  value?: string;
  unrestricted_value?: string;
  data?: {
    city?: string | null;
    settlement?: string | null;
    street_with_type?: string | null;
    house?: string | null;
    flat?: string | null;
    geo_lat?: string | null;
    geo_lon?: string | null;
    qc_geo?: string | null;
  };
}

/**
 * Queries DaData Address Suggestions API when DADATA_API_KEY is configured on the server;
 * automatically falls back to local Saint Petersburg suggestions if unset or unreachable.
 */
export async function suggestAddresses(
  queryRaw: string,
  cityHint = 'Санкт-Петербург',
  count = 6,
): Promise<{ suggestions: AddressSuggestion[]; provider: 'dadata' | 'local' }> {
  const query = queryRaw.trim().slice(0, 180);
  const safeCount = Math.max(1, Math.min(10, Math.floor(count)));

  if (!isDaDataConfigured() || query.length < 2) {
    return {
      suggestions: suggestAddressesLocal(query, safeCount),
      provider: 'local',
    };
  }

  const apiKey = getRuntimeIntegrationSecret('dadata', 'apiKey').trim();
  const pubCfg = getRuntimeIntegrationPublicConfig('dadata');
  const effectiveCity = (typeof pubCfg.cityHint === 'string' && pubCfg.cityHint.trim()) || cityHint;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const response = await fetch('https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Token ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        count: safeCount,
        locations: effectiveCity ? [{ city: effectiveCity }] : undefined,
        locations_boost: [{ kladr_id: '7800000000000' }], // Prioritize Saint Petersburg
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`DaData HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { suggestions?: DaDataRawSuggestion[] };
    const rows = Array.isArray(payload.suggestions) ? payload.suggestions : [];

    const mapped: AddressSuggestion[] = rows
      .filter((item) => typeof item.value === 'string' && item.value.trim().length > 0)
      .map((item) => {
        const d = item.data ?? {};
        const lat = d.geo_lat != null && d.geo_lat !== '' ? Number(d.geo_lat) : null;
        const lon = d.geo_lon != null && d.geo_lon !== '' ? Number(d.geo_lon) : null;
        return {
          value: item.value!.trim(),
          unrestrictedValue: (item.unrestricted_value || item.value!).trim(),
          city: d.city || d.settlement || undefined,
          street: d.street_with_type || undefined,
          house: d.house || undefined,
          flat: d.flat || undefined,
          lat: lat != null && Number.isFinite(lat) ? lat : null,
          lon: lon != null && Number.isFinite(lon) ? lon : null,
          qcGeo: d.qc_geo ?? undefined,
          source: 'dadata',
        };
      });

    return { suggestions: mapped, provider: 'dadata' };
  } catch (err) {
    console.warn('DaData suggest fallback to local:', err instanceof Error ? err.message : String(err));
    return {
      suggestions: suggestAddressesLocal(query, safeCount),
      provider: 'local',
    };
  } finally {
    clearTimeout(timer);
  }
}
