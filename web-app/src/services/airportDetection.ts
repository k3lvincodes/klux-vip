const AIRPORT_KEYWORDS = [
  'airport',
  'aeroport',
  'aéroport',
  'flughafen',
  'aeroporto',
  'aeropuerto',
  'terminal',
  'airfield',
  'heliport',
];

const IATA_CODES = new Set([
  'JFK', 'LGA', 'EWR', 'LAX', 'SFO', 'ORD', 'MDW', 'ATL', 'DFW', 'DEN',
  'MIA', 'FLL', 'BOS', 'SEA', 'LAS', 'MCO', 'CLT', 'PHX', 'IAH', 'HOU',
  'IAD', 'DCA', 'BWI', 'MSP', 'DTW', 'PHL', 'SLC', 'SAN', 'TPA', 'IND',
  'LHR', 'LGW', 'STN', 'LTN', 'LCY', 'MAN', 'BHX', 'EDI', 'GLA',
  'CDG', 'ORY', 'BVA', 'NCE', 'LYS', 'MRS', 'FRA', 'MUC', 'BER', 'DUS',
  'AMS', 'BRU', 'ZRH', 'GVA', 'VIE', 'MAD', 'BCN', 'FCO', 'MXP', 'LIN',
  'DXB', 'AUH', 'DOH', 'RUH', 'JED', 'LOS', 'ABV', 'PHC', 'KAN', 'ACC',
  'NBO', 'JNB', 'CPT', 'CAI', 'YYZ', 'YVR', 'YUL', 'SYD', 'MEL', 'BNE',
  'SIN', 'HKG', 'NRT', 'HND', 'ICN', 'GRU', 'GIG', 'MEX', 'CUN',
]);

export function isAirportAddress(address?: string | null): boolean {
  if (!address) return false;
  const lower = address.toLowerCase();
  if (AIRPORT_KEYWORDS.some((kw) => lower.includes(kw))) return true;

  const tokens = address.toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  return tokens.some((code) => IATA_CODES.has(code));
}

export function extractAirportCode(address?: string | null): string {
  if (!address) return 'AIRPORT';
  const paren = address.match(/\(([A-Z]{3})\)/);
  if (paren?.[1]) return paren[1];

  const tokens = address.toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  for (const t of tokens) {
    if (IATA_CODES.has(t)) return t;
  }

  return 'AIRPORT';
}
