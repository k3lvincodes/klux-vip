import { supabase } from '../lib/supabase';

export type ExperienceCategoryName = 'Sedans' | 'SUVs' | 'Vans' | 'Buses';

export interface FleetCategoryTier {
  name: ExperienceCategoryName;
  subtitle: string;
  passengers: number;
  luggage: number;
  priceMultiplier: number;
}

export interface FleetVehicleItem {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  maxPassengers: number | null;
  imageUrl: string | null;
  category: ExperienceCategoryName;
  hasDriverAssigned: boolean;
  features: string;
}

export const EXPERIENCE_CATEGORIES: FleetCategoryTier[] = [
  {
    name: 'Sedans',
    subtitle: 'Executive & luxury sedans • Up to 3 passengers',
    passengers: 3,
    luggage: 2,
    priceMultiplier: 1.0,
  },
  {
    name: 'SUVs',
    subtitle: 'Full-size luxury SUVs • Up to 6 passengers',
    passengers: 6,
    luggage: 5,
    priceMultiplier: 1.25,
  },
  {
    name: 'Vans',
    subtitle: 'Executive MPVs & passenger vans • Up to 8 passengers',
    passengers: 8,
    luggage: 6,
    priceMultiplier: 1.45,
  },
  {
    name: 'Buses',
    subtitle: 'VIP minibuses & luxury coaches • Up to 18 passengers',
    passengers: 18,
    luggage: 14,
    priceMultiplier: 1.8,
  },
];

export function normalizeCategory(raw?: string | null): ExperienceCategoryName | null {
  if (!raw) return null;
  const c = raw.trim().toLowerCase();
  if (c === 'none' || !c) return null;
  if (c === 'sedans' || c === 'sedan') return 'Sedans';
  if (c === 'suvs' || c === 'suv') return 'SUVs';
  if (c === 'vans' || c === 'van') return 'Vans';
  if (c === 'buses' || c === 'bus') return 'Buses';
  return null;
}

export async function getAllFleetCarsWithChauffeurStatus(): Promise<FleetVehicleItem[]> {
  const { data: vehicleRows, error: vehicleError } = await supabase
    .from('vehicles')
    .select('id, fleet_car_id, make, model, driver_id, is_active')
    .eq('is_active', true)
    .not('driver_id', 'is', null)
    .is('deleted_at', null);

  if (vehicleError) {
    throw vehicleError;
  }

  const assignedFleetIds = new Set<string>();
  const assignedModels = new Set<string>();

  (vehicleRows || []).forEach((v) => {
    if (v.fleet_car_id) assignedFleetIds.add(v.fleet_car_id);
    const make = (v.make || '').trim().toLowerCase();
    const model = (v.model || '').trim().toLowerCase();
    if (make && model) assignedModels.add(`${make} ${model}`);
  });

  const { data: fleetRows, error } = await supabase
    .from('fleet_cars')
    .select('id, make, model, year, max_passengers, image_url, features, category, is_available, is_featured')
    .eq('is_available', true)
    .is('deleted_at', null)
    .order('is_featured', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    throw error;
  }

  const items: FleetVehicleItem[] = [];
  for (const f of fleetRows || []) {
    const category = normalizeCategory(f.category);
    if (!category) continue;

    const make = f.make || 'VIP';
    const model = f.model || 'Vehicle';
    const norm = `${make.trim().toLowerCase()} ${model.trim().toLowerCase()}`;
    const hasChauffeur = assignedFleetIds.has(f.id) || assignedModels.has(norm);

    items.push({
      id: f.id,
      name: `${make} ${model}`,
      make,
      model,
      year: Number(f.year) || 2024,
      maxPassengers: typeof f.max_passengers === 'number' ? f.max_passengers : null,
      imageUrl: f.image_url || null,
      category,
      hasDriverAssigned: hasChauffeur,
      features: f.features || '',
    });
  }
  return items;
}

export interface CategoryFareRate {
  vehicleCategory: string;
  baseFare: number;
  perKmRate: number;
  perMinuteRate: number;
  vipAmount: number;
}

export async function getCategoryFareRates(
  countryCode = 'US'
): Promise<Record<string, CategoryFareRate>> {
  const { data, error } = await supabase
    .from('fare_rates')
    .select('vehicle_category, base_fare, per_km_rate, per_minute_rate, vip_amount, state_or_region')
    .ilike('country_code', countryCode)
    .is('state_or_region', null);

  if (error || !data) return {};

  const legacy = data.find((r) => !r.vehicle_category || r.vehicle_category === 'Default');
  const map: Record<string, CategoryFareRate> = {};

  for (const cat of ['Sedans', 'SUVs', 'Vans']) {
    const row = data.find((r) => r.vehicle_category === cat) || legacy;
    if (row) {
      map[cat] = {
        vehicleCategory: cat,
        baseFare: Number(row.base_fare) || 0,
        perKmRate: Number(row.per_km_rate) || 0,
        perMinuteRate: Number(row.per_minute_rate) || 0,
        vipAmount: Number(row.vip_amount) || 0,
      };
    }
  }
  return map;
}

export async function getMinTipPercentage(): Promise<number> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'min_tip_percentage')
      .maybeSingle();

    if (data && data.value !== null && data.value !== undefined) {
      const parsed = Number(data.value);
      if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 100) {
        return parsed;
      }
    }
  } catch {
    // fallback to 10%
  }
  return 10;
}
