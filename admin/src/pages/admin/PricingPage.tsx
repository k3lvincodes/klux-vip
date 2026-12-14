import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../lib/supabase';
import { Search, ChevronDown, Plus, X, Globe, TrendingUp, MapPin, DollarSign, RotateCcw, RotateCw, Percent } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { AdminDrawer } from '../../components/ui/AdminDrawer';
import { InlineConfirmButton } from '../../components/ui/InlineConfirmButton';

type PricingCategory = 'Sedans' | 'SUVs' | 'Vans';
const PRICING_CATEGORIES: PricingCategory[] = ['Sedans', 'SUVs', 'Vans'];

interface CountryState {
  name: string;
  vipAmount: number;
  inherited: boolean;
}

interface CategoryRateSet {
  vipAmount: number;
  perKmRate: number;
  baseFare: number;
  perMinuteRate: number;
  states: CountryState[];
}

interface SelectedCountry {
  code: string;
  name: string;
  flag: string;
  currencySymbol: string;
  activeCategory: PricingCategory;
  categories: Record<PricingCategory, CategoryRateSet>;
  expanded: boolean;
}

interface FareRate {
  id: string;
  country_code: string;
  state_or_region: string | null;
  vehicle_category?: string | null;
  vip_amount: number | null;
  per_km_rate: number | null;
  base_fare: number | null;
  per_minute_rate: number | null;
}

const COUNTRIES: { code: string; name: string; flag: string; states: string[] }[] = [
  { code: 'US', name: 'United States', flag: '🇺🇸', states: ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'] },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', states: ['England', 'Scotland', 'Wales', 'Northern Ireland'] },
  { code: 'CA', name: 'Canada', flag: '🇨🇦', states: ['Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador', 'Nova Scotia', 'Ontario', 'Prince Edward Island', 'Quebec', 'Saskatchewan', 'Northwest Territories', 'Nunavut', 'Yukon'] },
  { code: 'AU', name: 'Australia', flag: '🇦🇺', states: ['New South Wales', 'Victoria', 'Queensland', 'Western Australia', 'South Australia', 'Tasmania', 'Australian Capital Territory', 'Northern Territory'] },
  { code: 'NG', name: 'Nigeria', flag: '🇳🇬', states: ['Lagos', 'Abuja FCT', 'Rivers', 'Kano', 'Oyo', 'Kaduna', 'Delta', 'Edo', 'Ogun', 'Anambra', 'Akwa Ibom', 'Enugu', 'Benue', 'Kwara', 'Imo', 'Abia', 'Nasarawa', 'Plateau', 'Borno', 'Bauchi', 'Osun', 'Sokoto', 'Katsina', 'Zamfara', 'Cross River', 'Ondo', 'Ekiti', 'Kogi', 'Ebonyi', 'Gombe', 'Taraba', 'Adamawa', 'Yobe', 'Jigawa', 'Kebbi', 'Niger', 'Bayelsa'] },
  { code: 'BR', name: 'Brazil', flag: '🇧🇷', states: ['São Paulo', 'Rio de Janeiro', 'Minas Gerais', 'Bahia', 'Rio Grande do Sul', 'Paraná', 'Pernambuco', 'Ceará', 'Pará', 'Maranhão', 'Santa Catarina', 'Goiás', 'Amazonas', 'Espírito Santo', 'Rio Grande do Norte', 'Alagoas', 'Mato Grosso', 'Mato Grosso do Sul', 'Distrito Federal', 'Paraíba', 'Piauí', 'Sergipe', 'Rondônia', 'Tocantins', 'Amapá', 'Roraima', 'Acre'] },
  { code: 'DE', name: 'Germany', flag: '🇩🇪', states: ['Bavaria', 'North Rhine-Westphalia', 'Baden-Württemberg', 'Lower Saxony', 'Hesse', 'Berlin', 'Schleswig-Holstein', 'Brandenburg', 'Saxony', 'Rhineland-Palatinate', 'Thuringia', 'Hamburg', 'Saxony-Anhalt', 'Mecklenburg-Vorpommern', 'Saarland', 'Bremen'] },
  { code: 'FR', name: 'France', flag: '🇫🇷', states: ['Île-de-France', 'Auvergne-Rhône-Alpes', 'Nouvelle-Aquitaine', 'Occitanie', 'Hauts-de-France', "Provence-Alpes-Côte d'Azur", 'Bretagne', 'Normandie', 'Pays de la Loire', 'Grand Est', 'Bourgogne-Franche-Comté', 'Centre-Val de Loire', 'Corse'] },
  { code: 'ES', name: 'Spain', flag: '🇪🇸', states: ['Andalusia', 'Catalonia', 'Madrid', 'Valencia', 'Basque Country', 'Galicia', 'Castile and León', 'Aragon', 'Balearic Islands', 'Canary Islands', 'Murcia', 'Navarre', 'Extremadura', 'Castilla-La Mancha', 'Asturias', 'La Rioja', 'Cantabria'] },
  { code: 'IT', name: 'Italy', flag: '🇮🇹', states: ['Lombardy', 'Lazio', 'Campania', 'Sicily', 'Veneto', 'Emilia-Romagna', 'Piedmont', 'Apulia', 'Tuscany', 'Calabria', 'Sardinia', 'Liguria', 'Marche', 'Abruzzo', 'Friuli-Venezia Giulia', 'Trentino-Alto Adige', 'Umbria', 'Basilicata', 'Molise', 'Aosta Valley'] },
  { code: 'NL', name: 'Netherlands', flag: '🇳🇱', states: ['North Holland', 'South Holland', 'North Brabant', 'Gelderland', 'Utrecht', 'Overijssel', 'Limburg', 'Flevoland', 'Groningen', 'Drenthe', 'Friesland', 'Zeeland'] },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪', states: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Fujairah', 'Umm Al Quwain'] },
  { code: 'SA', name: 'Saudi Arabia', flag: '🇸🇦', states: ['Riyadh', 'Makkah', 'Madinah', 'Eastern Province', 'Asir', 'Tabuk', 'Qassim', 'Hail', 'Jazan', 'Najran', 'Al Bahah', 'Al Jawf', 'Northern Borders'] },
  { code: 'ZA', name: 'South Africa', flag: '🇿🇦', states: ['Gauteng', 'Western Cape', 'KwaZulu-Natal', 'Eastern Cape', 'Mpumalanga', 'Limpopo', 'North West', 'Free State', 'Northern Cape'] },
  { code: 'EG', name: 'Egypt', flag: '🇪🇬', states: ['Cairo', 'Alexandria', 'Giza', 'Port Said', 'Suez', 'Luxor', 'Aswan', 'Sharm El-Sheikh', 'Hurghada', 'Mansoura', 'Tanta', 'Ismailia', 'Damietta'] },
  { code: 'KE', name: 'Kenya', flag: '🇰🇪', states: ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Eldoret', 'Thika', 'Malindi', 'Nyeri', 'Machakos', 'Meru'] },
  { code: 'GH', name: 'Ghana', flag: '🇬🇭', states: ['Greater Accra', 'Ashanti', 'Western', 'Eastern', 'Central', 'Volta', 'Northern', 'Upper East', 'Upper West', 'Bono', 'Ahafo', 'Bono East', 'Oti', 'North East', 'Savannah', 'Western North'] },
  { code: 'IN', name: 'India', flag: '🇮🇳', states: ['Maharashtra', 'Delhi', 'Karnataka', 'Tamil Nadu', 'Uttar Pradesh', 'Gujarat', 'Rajasthan', 'West Bengal', 'Telangana', 'Andhra Pradesh', 'Kerala', 'Madhya Pradesh', 'Haryana', 'Punjab', 'Bihar', 'Odisha', 'Assam', 'Chandigarh', 'Goa'] },
  { code: 'CN', name: 'China', flag: '🇨🇳', states: ['Beijing', 'Shanghai', 'Guangdong', 'Shenzhen', 'Jiangsu', 'Zhejiang', 'Sichuan', 'Hubei', 'Fujian', 'Hunan', 'Anhui', 'Henan', 'Shandong', 'Tianjin', 'Chongqing'] },
  { code: 'JP', name: 'Japan', flag: '🇯🇵', states: ['Tokyo', 'Osaka', 'Kanagawa', 'Aichi', 'Saitama', 'Chiba', 'Hyogo', 'Hokkaido', 'Fukuoka', 'Shizuoka', 'Ibaraki', 'Hiroshima', 'Kyoto', 'Miyagi', 'Niigata', 'Gunma'] },
  { code: 'KR', name: 'South Korea', flag: '🇰🇷', states: ['Seoul', 'Busan', 'Incheon', 'Daegu', 'Daejeon', 'Gwangju', 'Suwon', 'Ulsan', 'Seongnam', 'Goyang', 'Changwon', 'Yongin'] },
  { code: 'SG', name: 'Singapore', flag: '🇸🇬', states: ['Central', 'East', 'North', 'North-East', 'West'] },
  { code: 'MY', name: 'Malaysia', flag: '🇲🇾', states: ['Kuala Lumpur', 'Selangor', 'Johor', 'Penang', 'Sabah', 'Sarawak', 'Perak', 'Pahang', 'Negeri Sembilan', 'Malacca', 'Kedah', 'Terengganu', 'Kelantan', 'Perlis', 'Labuan', 'Putrajaya'] },
  { code: 'TH', name: 'Thailand', flag: '🇹🇭', states: ['Bangkok', 'Phuket', 'Chon Buri', 'Chiang Mai', 'Samut Prakan', 'Nonthaburi', 'Pathum Thani', 'Songkhla', 'Surat Thani', 'Krabi'] },
  { code: 'VN', name: 'Vietnam', flag: '🇻🇳', states: ['Ho Chi Minh City', 'Hanoi', 'Da Nang', 'Hai Phong', 'Can Tho', 'Binh Duong', 'Dong Nai', 'Ba Ria-Vung Tau', 'Quang Ninh', 'Thua Thien Hue', 'Khanh Hoa', 'Lam Dong'] },
  { code: 'PH', name: 'Philippines', flag: '🇵🇭', states: ['Metro Manila', 'Cebu', 'Davao', 'Cavite', 'Laguna', 'Rizal', 'Batangas', 'Pampanga', 'Bulacan', 'Negros Occidental', 'Iloilo', 'Pangasinan'] },
  { code: 'ID', name: 'Indonesia', flag: '🇮🇩', states: ['Jakarta', 'West Java', 'East Java', 'Central Java', 'North Sumatra', 'Bali', 'South Sulawesi', 'Banten', 'Lampung', 'Riau', 'South Sumatra', 'Yogyakarta', 'East Kalimantan'] },
  { code: 'TR', name: 'Turkey', flag: '🇹🇷', states: ['Istanbul', 'Ankara', 'Izmir', 'Bursa', 'Antalya', 'Mersin', 'Adana', 'Gaziantep', 'Konya', 'Kayseri', 'Diyarbakir', 'Eskisehir', 'Trabzon'] },
  { code: 'RU', name: 'Russia', flag: '🇷🇺', states: ['Moscow', 'Saint Petersburg', 'Moscow Oblast', 'Krasnodar Krai', 'Sverdlovsk Oblast', 'Tatarstan', 'Bashkortostan', 'Chelyabinsk Oblast', 'Nizhny Novgorod Oblast', 'Rostov Oblast', 'Samara Oblast', 'Krasnoyarsk Krai', 'Voronezh Oblast'] },
  { code: 'MX', name: 'Mexico', flag: '🇲🇽', states: ['Mexico City', 'State of Mexico', 'Jalisco', 'Nuevo León', 'Puebla', 'Guanajuato', 'Chihuahua', 'Baja California', 'Veracruz', 'Yucatán', 'Quintana Roo', 'Sinaloa', 'Sonora', 'Michoacán', 'Oaxaca', 'Chiapas', 'Tamaulipas', 'Coahuila', 'Hidalgo', 'Tabasco'] },
  { code: 'AR', name: 'Argentina', flag: '🇦🇷', states: ['Buenos Aires', 'Córdoba', 'Santa Fe', 'Mendoza', 'Tucumán', 'Entre Ríos', 'Salta', 'Chaco', 'Corrientes', 'Misiones', 'Santiago del Estero', 'San Juan', 'Río Negro', 'Neuquén', 'Formosa', 'Chubut', 'San Luis', 'La Pampa', 'Catamarca', 'La Rioja', 'Santa Cruz', 'Tierra del Fuego', 'Jujuy'] },
  { code: 'CL', name: 'Chile', flag: '🇨🇱', states: ['Santiago', 'Valparaíso', 'Biobío', 'Los Lagos', 'Araucanía', 'Coquimbo', 'Antofagasta', 'Maule', "O'Higgins", 'Los Ríos', 'Arica y Parinacota', 'Tarapacá', 'Atacama', 'Magallanes', 'Ñuble'] },
  { code: 'CO', name: 'Colombia', flag: '🇨🇴', states: ['Bogotá', 'Antioquia', 'Valle del Cauca', 'Cundinamarca', 'Atlántico', 'Santander', 'Bolívar', 'Nariño', 'Cauca', 'Magdalena', 'Boyacá', 'Caldas', 'Risaralda', 'Quindío', 'Meta', 'Córdoba', 'Sucre', 'Norte de Santander'] },
  { code: 'PT', name: 'Portugal', flag: '🇵🇹', states: ['Lisbon', 'Porto', 'Braga', 'Coimbra', 'Aveiro', 'Faro', 'Madeira', 'Azores', 'Setúbal', 'Viseu', 'Leiria', 'Évora', 'Santarém', 'Vila Real'] },
  { code: 'IE', name: 'Ireland', flag: '🇮🇪', states: ['Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford', 'Kilkenny', 'Drogheda', 'Dundalk', 'Bray', 'Swords', 'Navan', 'Tralee'] },
  { code: 'SE', name: 'Sweden', flag: '🇸🇪', states: ['Stockholm', 'Västra Götaland', 'Skåne', 'Uppsala', 'Östergötland', 'Jönköping', 'Dalarna', 'Gävleborg', 'Västmanland', 'Norrbotten', 'Västerbotten', 'Halland', 'Södermanland', 'Värmland'] },
  { code: 'NO', name: 'Norway', flag: '🇳🇴', states: ['Oslo', 'Viken', 'Vestland', 'Trøndelag', 'Rogaland', 'Innlandet', 'Agder', 'Møre og Romsdal', 'Troms og Finnmark', 'Nordland', 'Vestfold og Telemark'] },
  { code: 'DK', name: 'Denmark', flag: '🇩🇰', states: ['Capital Region', 'Central Denmark', 'Southern Denmark', 'North Denmark', 'Zealand'] },
  { code: 'FI', name: 'Finland', flag: '🇫🇮', states: ['Uusimaa', 'Pirkanmaa', 'Southwest Finland', 'Northern Ostrobothnia', 'Central Finland', 'Satakunta', 'South Karelia', 'Lapland', 'Päijät-Häme', 'Kymenlaakso', 'Etelä-Savo', 'North Karelia'] },
  { code: 'CH', name: 'Switzerland', flag: '🇨🇭', states: ['Zürich', 'Bern', 'Vaud', 'Aargau', 'St. Gallen', 'Geneva', 'Lucerne', 'Ticino', 'Basel-Stadt', 'Basel-Landschaft', 'Fribourg', 'Valais', 'Graubünden', 'Solothurn', 'Thurgau', 'Neuchâtel', 'Schwyz', 'Zug', 'Schaffhausen', 'Jura'] },
  { code: 'AT', name: 'Austria', flag: '🇦🇹', states: ['Vienna', 'Lower Austria', 'Upper Austria', 'Styria', 'Tyrol', 'Carinthia', 'Salzburg', 'Vorarlberg', 'Burgenland'] },
  { code: 'BE', name: 'Belgium', flag: '🇧🇪', states: ['Flemish Region', 'Walloon Region', 'Brussels-Capital Region'] },
  { code: 'PL', name: 'Poland', flag: '🇵🇱', states: ['Masovia', 'Lesser Poland', 'Silesia', 'Greater Poland', 'Lower Silesia', 'Lodz', 'Pomerania', 'Lublin', 'West Pomerania', 'Kuyavia-Pomerania', 'Podkarpacie', 'Warmia-Masuria', 'Swietokrzyskie', 'Podlaskie', 'Lubusz', 'Opole'] },
  { code: 'GR', name: 'Greece', flag: '🇬🇷', states: ['Attica', 'Central Macedonia', 'Thessaly', 'Western Greece', 'Crete', 'Eastern Macedonia and Thrace', 'Peloponnese', 'Epirus', 'Central Greece', 'South Aegean', 'North Aegean', 'Ionian Islands'] },
  { code: 'CZ', name: 'Czech Republic', flag: '🇨🇿', states: ['Prague', 'Central Bohemia', 'South Moravia', 'Moravia-Silesia', 'Plzeň', 'Liberec', 'Olomouc', 'South Bohemia', 'Ústí nad Labem', 'Hradec Králové', 'Zlín', 'Karlovy Vary', 'Vysočina', 'Pardubice'] },
  { code: 'HU', name: 'Hungary', flag: '🇭🇺', states: ['Budapest', 'Pest', 'Borsod-Abaúj-Zemplén', 'Hajdú-Bihar', 'Bács-Kiskun', 'Győr-Moson-Sopron', 'Szabolcs-Szatmár-Bereg', 'Csongrád-Csanád', 'Baranya', 'Jász-Nagykun-Szolnok', 'Veszprém', 'Fejér', 'Békés', 'Tolna', 'Somogy', 'Vas', 'Heves', 'Nógrád', 'Zala', 'Komárom-Esztergom'] },
  { code: 'RO', name: 'Romania', flag: '🇷🇴', states: ['Bucharest', 'Cluj', 'Timiș', 'Iași', 'Constanța', 'Brașov', 'Galați', 'Dolj', 'Bihor', 'Prahova', 'Argeș', 'Sibiu', 'Mureș', 'Bacău', 'Maramureș', 'Arad', 'Suceava', 'Neamț', 'Olt', 'Vâlcea'] },
  { code: 'IL', name: 'Israel', flag: '🇮🇱', states: ['Tel Aviv', 'Jerusalem', 'Haifa', 'Central District', 'Southern District', 'Northern District'] },
  { code: 'QA', name: 'Qatar', flag: '🇶🇦', states: ['Doha', 'Al Rayyan', 'Al Wakrah', 'Umm Salal', 'Al Khor', 'Al Shamal', 'Al Daayen'] },
  { code: 'KW', name: 'Kuwait', flag: '🇰🇼', states: ['Al Asimah', 'Hawalli', 'Farwaniya', 'Ahmadi', 'Jahra', 'Mubarak Al-Kabeer'] },
  { code: 'OM', name: 'Oman', flag: '🇴🇲', states: ['Muscat', 'Dhofar', 'Musandam', 'Al Buraimi', 'Ad Dakhiliyah', 'Al Batinah North', 'Al Batinah South', 'Ash Sharqiyah North', 'Ash Sharqiyah South', 'Adh Dhahirah', 'Al Wusta'] },
  { code: 'JO', name: 'Jordan', flag: '🇯🇴', states: ['Amman', 'Zarqa', 'Irbid', 'Balqa', 'Aqaba', 'Madaba', 'Mafraq', 'Karak', 'Tafilah', "Ma'an", 'Jerash', 'Ajloun'] },
  { code: 'MA', name: 'Morocco', flag: '🇲🇦', states: ['Casablanca-Settat', 'Rabat-Salé-Kénitra', 'Marrakech-Safi', 'Fès-Meknès', 'Tangier-Tetouan-Al Hoceima', 'Souss-Massa', 'Oriental', 'Drâa-Tafilalet', 'Béni Mellal-Khénifra', 'Guelmim-Oued Noun', 'Laâyoune-Sakia El Hamra', 'Dakhla-Oued Ed-Dahab'] },
  { code: 'DZ', name: 'Algeria', flag: '🇩🇿', states: ['Algiers', 'Oran', 'Constantine', 'Annaba', 'Blida', 'Sétif', 'Tlemcen', 'Béjaïa', 'Batna', 'Sidi Bel Abbès', 'Biskra', 'Tizi Ouzou', 'Chlef', 'Boumerdès', 'Médéa', 'Ouargla', 'Mostaganem', 'Skikda', 'Mascara', 'El Oued'] },
  { code: 'TZ', name: 'Tanzania', flag: '🇹🇿', states: ['Dar es Salaam', 'Mwanza', 'Arusha', 'Mbeya', 'Zanzibar', 'Tanga', 'Morogoro', 'Kilimanjaro', 'Iringa', 'Dodoma', 'Mtwara', 'Kigoma', 'Tabora', 'Shinyanga', 'Rukwa', 'Songwe'] },
  { code: 'UG', name: 'Uganda', flag: '🇺🇬', states: ['Kampala', 'Wakiso', 'Mukono', 'Mbale', 'Mbarara', 'Gulu', 'Jinja', 'Lira', 'Masaka', 'Kasese', 'Hoima', 'Arua', 'Busia', 'Soroti', 'Kabarole'] },
  { code: 'ET', name: 'Ethiopia', flag: '🇪🇹', states: ['Addis Ababa', 'Oromia', 'Amhara', 'Southern Nations', 'Tigray', 'Sidama', 'Afar', 'Somali', 'Benishangul-Gumuz', 'Gambela', 'Harari'] },
  { code: 'CM', name: 'Cameroon', flag: '🇨🇲', states: ['Yaoundé', 'Douala', 'Garoua', 'Bamenda', 'Maroua', 'Bafoussam', 'Nkongsamba', 'Kribi', 'Limbe', 'Ebolowa'] },
  { code: 'CI', name: "Côte d'Ivoire", flag: '🇨🇮', states: ['Abidjan', 'Yamoussoukro', 'Bouaké', 'Daloa', 'San-Pédro', 'Korhogo', 'Man', 'Gagnoa', 'Divo', 'Anyama'] },
  { code: 'SN', name: 'Senegal', flag: '🇸🇳', states: ['Dakar', 'Thiès', 'Diourbel', 'Saint-Louis', 'Kaolack', 'Ziguinchor', 'Louga', 'Fatick', 'Kolda', 'Kédougou', 'Kaffrine', 'Matam', 'Sédhiou', 'Tambacounda'] },
  { code: 'PK', name: 'Pakistan', flag: '🇵🇰', states: ['Sindh', 'Punjab', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad', 'Azad Kashmir', 'Gilgit-Baltistan'] },
  { code: 'BD', name: 'Bangladesh', flag: '🇧🇩', states: ['Dhaka', 'Chittagong', 'Khulna', 'Rajshahi', 'Sylhet', 'Barisal', 'Rangpur', 'Mymensingh'] },
  { code: 'LK', name: 'Sri Lanka', flag: '🇱🇰', states: ['Western Province', 'Central Province', 'Southern Province', 'Northern Province', 'Eastern Province', 'North Western Province', 'North Central Province', 'Uva Province', 'Sabaragamuwa Province'] },
  { code: 'NZ', name: 'New Zealand', flag: '🇳🇿', states: ['Auckland', 'Wellington', 'Canterbury', 'Waikato', 'Bay of Plenty', 'Otago', 'Manawatu-Whanganui', "Hawke's Bay", 'Taranaki', 'Southland', 'Northland', 'Tasman', 'Marlborough', 'West Coast', 'Nelson', 'Gisborne'] },
  { code: 'PE', name: 'Peru', flag: '🇵🇪', states: ['Lima', 'Arequipa', 'Cusco', 'La Libertad', 'Lambayeque', 'Piura', 'Junín', 'Cajamarca', 'San Martín', 'Puno', 'Ica', 'Ancash', 'Callao', 'Loreto', 'Tacna', 'Ucayali', 'Huánuco', 'Ayacucho', 'Apurímac', 'Amazonas', 'Huancavelica', 'Moquegua', 'Pasco', 'Tumbes', 'Madre de Dios'] },
  { code: 'UA', name: 'Ukraine', flag: '🇺🇦', states: ['Kyiv', 'Kharkiv', 'Dnipro', 'Odesa', 'Lviv', 'Mykolaiv', 'Zaporizhzhia', 'Vinnytsia', 'Poltava', 'Chernihiv', 'Sumy', 'Zhytomyr', 'Cherkasy', 'Rivne', 'Ivano-Frankivsk', 'Khmelnytskyi', 'Ternopil', 'Volyn', 'Kirovohrad', 'Chernivtsi', 'Zakarpattia'] },
  { code: 'KZ', name: 'Kazakhstan', flag: '🇰🇿', states: ['Almaty', 'Astana', 'Shymkent', 'Karaganda', 'Aktobe', 'Pavlodar', 'East Kazakhstan', 'Atyrau', 'Kostanay', 'West Kazakhstan', 'Kyzylorda', 'Mangystau', 'Turkistan', 'North Kazakhstan', 'Abai', 'Zhetysu', 'Ulytau'] },
];

const COUNTRY_CURRENCY: Record<string, { symbol: string; code: string }> = {
  US: { symbol: '$', code: 'USD' },
  GB: { symbol: '£', code: 'GBP' },
  CA: { symbol: 'CA$', code: 'CAD' },
  AU: { symbol: 'A$', code: 'AUD' },
  NG: { symbol: '₦', code: 'NGN' },
  BR: { symbol: 'R$', code: 'BRL' },
  DE: { symbol: '€', code: 'EUR' },
  FR: { symbol: '€', code: 'EUR' },
  ES: { symbol: '€', code: 'EUR' },
  IT: { symbol: '€', code: 'EUR' },
  NL: { symbol: '€', code: 'EUR' },
  PT: { symbol: '€', code: 'EUR' },
  IE: { symbol: '€', code: 'EUR' },
  BE: { symbol: '€', code: 'EUR' },
  AT: { symbol: '€', code: 'EUR' },
  GR: { symbol: '€', code: 'EUR' },
  FI: { symbol: '€', code: 'EUR' },
  EE: { symbol: '€', code: 'EUR' },
  LV: { symbol: '€', code: 'EUR' },
  LT: { symbol: '€', code: 'EUR' },
  SK: { symbol: '€', code: 'EUR' },
  SI: { symbol: '€', code: 'EUR' },
  MT: { symbol: '€', code: 'EUR' },
  CY: { symbol: '€', code: 'EUR' },
  AE: { symbol: 'د.إ', code: 'AED' },
  SA: { symbol: '﷼', code: 'SAR' },
  QA: { symbol: '﷼', code: 'QAR' },
  KW: { symbol: 'د.ك', code: 'KWD' },
  OM: { symbol: '﷼', code: 'OMR' },
  JO: { symbol: 'د.ا', code: 'JOD' },
  IL: { symbol: '₪', code: 'ILS' },
  ZA: { symbol: 'R', code: 'ZAR' },
  EG: { symbol: 'E£', code: 'EGP' },
  KE: { symbol: 'KSh', code: 'KES' },
  GH: { symbol: 'GH₵', code: 'GHS' },
  TZ: { symbol: 'TSh', code: 'TZS' },
  UG: { symbol: 'USh', code: 'UGX' },
  ET: { symbol: 'Br', code: 'ETB' },
  CM: { symbol: 'FCFA', code: 'XAF' },
  CI: { symbol: 'FCFA', code: 'XOF' },
  SN: { symbol: 'FCFA', code: 'XOF' },
  MA: { symbol: 'د.م.', code: 'MAD' },
  DZ: { symbol: 'د.ج', code: 'DZD' },
  IN: { symbol: '₹', code: 'INR' },
  PK: { symbol: 'Rs', code: 'PKR' },
  BD: { symbol: '৳', code: 'BDT' },
  LK: { symbol: 'Rs', code: 'LKR' },
  CN: { symbol: '¥', code: 'CNY' },
  JP: { symbol: '¥', code: 'JPY' },
  KR: { symbol: '₩', code: 'KRW' },
  SG: { symbol: 'S$', code: 'SGD' },
  MY: { symbol: 'RM', code: 'MYR' },
  TH: { symbol: '฿', code: 'THB' },
  VN: { symbol: '₫', code: 'VND' },
  PH: { symbol: '₱', code: 'PHP' },
  ID: { symbol: 'Rp', code: 'IDR' },
  TR: { symbol: '₺', code: 'TRY' },
  RU: { symbol: '₽', code: 'RUB' },
  MX: { symbol: 'MX$', code: 'MXN' },
  AR: { symbol: 'AR$', code: 'ARS' },
  CL: { symbol: 'CL$', code: 'CLP' },
  CO: { symbol: 'CO$', code: 'COP' },
  PE: { symbol: 'S/.', code: 'PEN' },
  NZ: { symbol: 'NZ$', code: 'NZD' },
  PL: { symbol: 'zł', code: 'PLN' },
  CZ: { symbol: 'Kč', code: 'CZK' },
  HU: { symbol: 'Ft', code: 'HUF' },
  RO: { symbol: 'lei', code: 'RON' },
  SE: { symbol: 'kr', code: 'SEK' },
  NO: { symbol: 'kr', code: 'NOK' },
  DK: { symbol: 'kr', code: 'DKK' },
  CH: { symbol: 'CHF', code: 'CHF' },
  UAH: { symbol: '₴', code: 'UAH' },
  KZ: { symbol: '₸', code: 'KZT' },
};

const CURRENCY_DEFAULTS: Record<string, { perKmRate: number; baseFare: number; perMinuteRate: number }> = {
  USD: { perKmRate: 1.85, baseFare: 3.5, perMinuteRate: 0.45 },
  GBP: { perKmRate: 1.45, baseFare: 2.8, perMinuteRate: 0.35 },
  CAD: { perKmRate: 2.45, baseFare: 4.5, perMinuteRate: 0.6 },
  AUD: { perKmRate: 2.75, baseFare: 5.0, perMinuteRate: 0.65 },
  NGN: { perKmRate: 250, baseFare: 500, perMinuteRate: 80 },
  BRL: { perKmRate: 3.5, baseFare: 7.0, perMinuteRate: 0.9 },
  EUR: { perKmRate: 1.7, baseFare: 3.2, perMinuteRate: 0.42 },
  AED: { perKmRate: 3.0, baseFare: 12.0, perMinuteRate: 0.5 },
  SAR: { perKmRate: 3.0, baseFare: 12.0, perMinuteRate: 0.5 },
  QAR: { perKmRate: 3.0, baseFare: 12.0, perMinuteRate: 0.5 },
  KWD: { perKmRate: 0.6, baseFare: 1.2, perMinuteRate: 0.15 },
  OMR: { perKmRate: 0.5, baseFare: 1.0, perMinuteRate: 0.12 },
  JOD: { perKmRate: 0.6, baseFare: 1.2, perMinuteRate: 0.15 },
  ILS: { perKmRate: 6.5, baseFare: 12.0, perMinuteRate: 1.6 },
  ZAR: { perKmRate: 12.0, baseFare: 25.0, perMinuteRate: 3.0 },
  EGP: { perKmRate: 25.0, baseFare: 50.0, perMinuteRate: 8.0 },
  KES: { perKmRate: 80.0, baseFare: 150.0, perMinuteRate: 25.0 },
  GHS: { perKmRate: 8.0, baseFare: 15.0, perMinuteRate: 2.5 },
  TZS: { perKmRate: 1200, baseFare: 2500, perMinuteRate: 400 },
  UGX: { perKmRate: 2500, baseFare: 5000, perMinuteRate: 800 },
  ETB: { perKmRate: 55.0, baseFare: 100.0, perMinuteRate: 18.0 },
  XAF: { perKmRate: 750, baseFare: 1500, perMinuteRate: 250 },
  XOF: { perKmRate: 750, baseFare: 1500, perMinuteRate: 250 },
  MAD: { perKmRate: 10.0, baseFare: 20.0, perMinuteRate: 3.0 },
  DZD: { perKmRate: 65.0, baseFare: 120.0, perMinuteRate: 20.0 },
  INR: { perKmRate: 45.0, baseFare: 80.0, perMinuteRate: 12.0 },
  PKR: { perKmRate: 180, baseFare: 350, perMinuteRate: 55 },
  BDT: { perKmRate: 80.0, baseFare: 150.0, perMinuteRate: 25.0 },
  LKR: { perKmRate: 300, baseFare: 600, perMinuteRate: 90 },
  CNY: { perKmRate: 8.0, baseFare: 15.0, perMinuteRate: 2.5 },
  JPY: { perKmRate: 200, baseFare: 400, perMinuteRate: 60 },
  KRW: { perKmRate: 2500, baseFare: 5000, perMinuteRate: 800 },
  SGD: { perKmRate: 2.5, baseFare: 4.5, perMinuteRate: 0.6 },
  MYR: { perKmRate: 4.5, baseFare: 8.0, perMinuteRate: 1.2 },
  THB: { perKmRate: 35.0, baseFare: 65.0, perMinuteRate: 10.0 },
  VND: { perKmRate: 15000, baseFare: 30000, perMinuteRate: 4500 },
  PHP: { perKmRate: 55.0, baseFare: 100.0, perMinuteRate: 16.0 },
  IDR: { perKmRate: 8000, baseFare: 15000, perMinuteRate: 2500 },
  TRY: { perKmRate: 35.0, baseFare: 65.0, perMinuteRate: 10.0 },
  RUB: { perKmRate: 80.0, baseFare: 150.0, perMinuteRate: 25.0 },
  MXN: { perKmRate: 25.0, baseFare: 45.0, perMinuteRate: 7.0 },
  ARS: { perKmRate: 800, baseFare: 1500, perMinuteRate: 250 },
  CLP: { perKmRate: 1000, baseFare: 2000, perMinuteRate: 300 },
  COP: { perKmRate: 3500, baseFare: 7000, perMinuteRate: 1100 },
  PEN: { perKmRate: 4.5, baseFare: 8.0, perMinuteRate: 1.2 },
  NZD: { perKmRate: 2.9, baseFare: 5.5, perMinuteRate: 0.7 },
  PLN: { perKmRate: 7.5, baseFare: 14.0, perMinuteRate: 2.0 },
  CZK: { perKmRate: 45.0, baseFare: 85.0, perMinuteRate: 13.0 },
  HUF: { perKmRate: 700, baseFare: 1300, perMinuteRate: 200 },
  RON: { perKmRate: 8.5, baseFare: 16.0, perMinuteRate: 2.5 },
  SEK: { perKmRate: 12.0, baseFare: 22.0, perMinuteRate: 3.5 },
  NOK: { perKmRate: 13.0, baseFare: 24.0, perMinuteRate: 3.8 },
  DKK: { perKmRate: 9.0, baseFare: 17.0, perMinuteRate: 2.7 },
  CHF: { perKmRate: 2.0, baseFare: 3.8, perMinuteRate: 0.5 },
  UAH: { perKmRate: 35.0, baseFare: 65.0, perMinuteRate: 10.0 },
  KZT: { perKmRate: 500, baseFare: 1000, perMinuteRate: 150 },
};

function getCurrency(countryCode: string) {
  return COUNTRY_CURRENCY[countryCode] || { symbol: '$', code: 'USD' };
}

function getDefaultRates(countryCode: string) {
  const currency = getCurrency(countryCode);
  return CURRENCY_DEFAULTS[currency.code] || CURRENCY_DEFAULTS.USD;
}

const SELECTED_COUNTRY_CODES = ['US', 'GB', 'CA', 'AU', 'NG', 'BR'];

export default function PricingPage() {
  const toast = useToast();
  const [selectedCountries, setSelectedCountries] = useState<SelectedCountry[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [modalError, setModalError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [minTipPercent, setMinTipPercent] = useState<string>('10');
  const [savingTip, setSavingTip] = useState(false);
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});

  function getDraftValue(key: string, fallbackNum: number): string {
    return key in draftInputs ? draftInputs[key] : String(fallbackNum);
  }

  function setDraftValue(key: string, val: string) {
    setDraftInputs(prev => ({ ...prev, [key]: val }));
  }

  function commitCategoryDraft(
    code: string,
    category: PricingCategory,
    field: 'baseFare' | 'perKmRate' | 'perMinuteRate',
    currentRates: CategoryRateSet
  ) {
    const key = `${code}|${category}|${field}`;
    const raw = draftInputs[key];
    if (raw === undefined) return;
    const parsed = Math.max(0, parseFloat(raw) || 0);
    setDraftInputs(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const updated = { ...currentRates, [field]: parsed };
    setLocalCategoryRates(code, category, { [field]: parsed });
    saveCategoryRates(code, category, updated);
  }

  function commitStateDraft(
    code: string,
    category: PricingCategory,
    stateName: string
  ) {
    const key = `${code}|${category}|state|${stateName}`;
    const raw = draftInputs[key];
    if (raw === undefined) return;
    const parsed = Math.max(0, parseFloat(raw) || 0);
    setDraftInputs(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setLocalStateVip(code, category, stateName, parsed);
    saveStateVip(code, category, stateName, parsed);
  }

  useEffect(() => {
    loadCountries();
    loadMinTipSetting();
  }, []);

  async function loadMinTipSetting() {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'min_tip_percentage')
        .maybeSingle();
      if (error) return;
      if (data && data.value !== null && data.value !== undefined) {
        const parsed = Math.min(100, Math.max(0, Math.round(Number(data.value))));
        if (!Number.isNaN(parsed)) {
          setMinTipPercent(String(parsed));
        }
      }
    } catch {
      // fallback to default 10
    }
  }

  async function saveMinTipSetting() {
    const trimmed = String(minTipPercent).trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
      toast.error('Please enter a whole number percentage between 0 and 100');
      return;
    }
    setSavingTip(true);
    try {
      const { error: upsertErr } = await supabase
        .from('app_settings')
        .upsert(
          { key: 'min_tip_percentage', value: parsed, updated_at: new Date().toISOString() },
          { onConflict: 'key' }
        );
      if (upsertErr) throw upsertErr;
      toast.success(`Minimum chauffeur tip updated to ${parsed}%`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update minimum tip percentage');
    } finally {
      setSavingTip(false);
    }
  }

  async function loadCountries() {
    setLoading(true);
    setError(null);
    try {
      const { data, error } = await supabase.from('fare_rates').select('*').order('country_code');
      if (error) throw error;
      const dbRates = (data as FareRate[] | null) || [];

      const grouped = new Map<string, FareRate[]>();
      for (const r of dbRates) {
        const key = r.country_code.toUpperCase();
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push(r);
      }

      const countryMap = new Map(COUNTRIES.map(c => [c.code, c]));
      const result: SelectedCountry[] = [];
      const processed = new Set<string>();

      const countryCodes = grouped.size > 0
        ? [...grouped.keys()]
        : SELECTED_COUNTRY_CODES;

      for (const code of countryCodes) {
        if (processed.has(code)) continue;
        const info = countryMap.get(code);
        if (!info) continue;
        processed.add(code);

        const existing = grouped.get(code) || [];
        const defaults = getDefaultRates(code);
        const legacyDefault = existing.find(
          r => !r.state_or_region && (!r.vehicle_category || r.vehicle_category === 'Default')
        );

        const categories = {} as Record<PricingCategory, CategoryRateSet>;
        for (const cat of PRICING_CATEGORIES) {
          const catRows = existing.filter(r => r.vehicle_category === cat);
          const catCountryRow = catRows.find(r => !r.state_or_region) || legacyDefault;
          const catStateRows = catRows.filter(r => r.state_or_region);

          const baseFare = catCountryRow?.base_fare ?? defaults.baseFare;
          const perKmRate = catCountryRow?.per_km_rate ?? defaults.perKmRate;
          const perMinuteRate = catCountryRow?.per_minute_rate ?? defaults.perMinuteRate;
          const vipAmount = catCountryRow?.vip_amount ?? 0;

          categories[cat] = {
            vipAmount,
            perKmRate,
            baseFare,
            perMinuteRate,
            states: info.states.map(s => {
              const match = catStateRows.find(r => r.state_or_region === s);
              return {
                name: s,
                vipAmount: match?.vip_amount ?? baseFare,
                inherited: !match,
              };
            }),
          };
        }

        result.push({
          code,
          name: info.name,
          flag: info.flag,
          currencySymbol: getCurrency(code).symbol,
          activeCategory: 'Sedans',
          categories,
          expanded: false,
        });
      }

      setSelectedCountries(result);
    } catch (err) {
      setError('Failed to load tariff data');
    } finally {
      setLoading(false);
    }
  }

  async function addCountry(code: string) {
    const info = COUNTRIES.find(c => c.code === code);
    if (!info) return;
    if (selectedCountries.some(c => c.code === code)) return;

    setAdding(true);
    setModalError('');

    const defaults = getDefaultRates(code);
    const categories = {} as Record<PricingCategory, CategoryRateSet>;
    for (const cat of PRICING_CATEGORIES) {
      categories[cat] = {
        vipAmount: 0,
        perKmRate: defaults.perKmRate,
        baseFare: defaults.baseFare,
        perMinuteRate: defaults.perMinuteRate,
        states: info.states.map(s => ({ name: s, vipAmount: 0, inherited: true })),
      };
    }

    const newCountry: SelectedCountry = {
      code,
      name: info.name,
      flag: info.flag,
      currencySymbol: getCurrency(code).symbol,
      activeCategory: 'Sedans',
      categories,
      expanded: false,
    };

    const { error } = await supabase.from('fare_rates').insert(
      PRICING_CATEGORIES.map(cat => ({
        country_code: code.toLowerCase(),
        state_or_region: null,
        vehicle_category: cat,
        per_km_rate: defaults.perKmRate,
        base_fare: defaults.baseFare,
        per_minute_rate: defaults.perMinuteRate,
        vip_amount: 0,
      }))
    );

    if (error) {
      setModalError(error.message || 'Failed to add jurisdiction. Please try again.');
      toast.error(error.message || 'Failed to add jurisdiction');
      setAdding(false);
      return;
    }

    setSelectedCountries(prev => [...prev, newCountry]);
    setShowModal(false);
    setSearchQuery('');
    setAdding(false);
    toast.success(`Jurisdiction added: ${info.name}`);
  }

  async function removeCountry(code: string) {
    const { error } = await supabase.from('fare_rates').delete().eq('country_code', code.toLowerCase());
    if (error) {
      toast.error('Failed to remove jurisdiction');
      return;
    }
    setSelectedCountries(prev => prev.filter(c => c.code !== code));
    toast.success('Operating jurisdiction removed');
  }

  function setCountryActiveCategory(code: string, category: PricingCategory) {
    setSelectedCountries(prev =>
      prev.map(c => (c.code === code ? { ...c, activeCategory: category } : c))
    );
  }

  function setLocalCategoryRates(
    code: string,
    category: PricingCategory,
    patch: Partial<Pick<CategoryRateSet, 'perKmRate' | 'baseFare' | 'perMinuteRate' | 'vipAmount'>>
  ) {
    setSelectedCountries(prev =>
      prev.map(c =>
        c.code === code
          ? {
              ...c,
              categories: {
                ...c.categories,
                [category]: { ...c.categories[category], ...patch },
              },
            }
          : c
      )
    );
  }

  async function saveCategoryRates(
    code: string,
    category: PricingCategory,
    rates: Pick<CategoryRateSet, 'perKmRate' | 'baseFare' | 'perMinuteRate' | 'vipAmount'>
  ) {
    const cleanBase = Math.max(0, Number.isFinite(rates.baseFare) ? rates.baseFare : 0);
    const cleanKm = Math.max(0, Number.isFinite(rates.perKmRate) ? rates.perKmRate : 0);
    const cleanMin = Math.max(0, Number.isFinite(rates.perMinuteRate) ? rates.perMinuteRate : 0);
    const cleanVip = Math.max(0, Number.isFinite(rates.vipAmount) ? rates.vipAmount : 0);

    const { data: existing } = await supabase
      .from('fare_rates')
      .select('id')
      .eq('country_code', code.toLowerCase())
      .eq('vehicle_category', category)
      .is('state_or_region', null)
      .maybeSingle();

    const dbPatch = {
      per_km_rate: cleanKm,
      base_fare: cleanBase,
      per_minute_rate: cleanMin,
      vip_amount: cleanVip,
    };

    let error;
    if (existing) {
      ({ error } = await supabase.from('fare_rates').update(dbPatch).eq('id', existing.id));
    } else {
      ({ error } = await supabase.from('fare_rates').insert({
        country_code: code.toLowerCase(),
        state_or_region: null,
        vehicle_category: category,
        ...dbPatch,
      }));
    }

    if (error) {
      toast.error(`Failed to update ${category} rates`);
      return;
    }
    toast.success(`${category} rates saved`);
  }

  function setLocalStateVip(code: string, category: PricingCategory, stateName: string, amount: number) {
    setSelectedCountries(prev =>
      prev.map(c =>
        c.code === code
          ? {
              ...c,
              categories: {
                ...c.categories,
                [category]: {
                  ...c.categories[category],
                  states: c.categories[category].states.map(s =>
                    s.name === stateName ? { ...s, vipAmount: amount, inherited: false } : s
                  ),
                },
              },
            }
          : c
      )
    );
  }

  async function saveStateVip(code: string, category: PricingCategory, stateName: string, amount: number) {
    const cleanAmount = Math.max(0, Number.isFinite(amount) ? amount : 0);
    const country = selectedCountries.find(c => c.code === code);
    const catRates = country?.categories[category];
    const defaults = getDefaultRates(code);

    const { data: existing } = await supabase
      .from('fare_rates')
      .select('id')
      .eq('country_code', code.toLowerCase())
      .eq('vehicle_category', category)
      .eq('state_or_region', stateName)
      .maybeSingle();

    let error;
    if (existing) {
      ({ error } = await supabase.from('fare_rates').update({ vip_amount: cleanAmount }).eq('id', existing.id));
    } else {
      ({ error } = await supabase.from('fare_rates').insert({
        country_code: code.toLowerCase(),
        state_or_region: stateName,
        vehicle_category: category,
        vip_amount: cleanAmount,
        per_km_rate: catRates?.perKmRate ?? defaults.perKmRate,
        base_fare: catRates?.baseFare ?? defaults.baseFare,
        per_minute_rate: catRates?.perMinuteRate ?? defaults.perMinuteRate,
      }));
    }

    if (error) {
      toast.error(`Failed to save ${stateName} override`);
      return;
    }
    toast.success(`${stateName} (${category}) override saved`);
  }

  async function resetStateToInherit(code: string, category: PricingCategory, stateName: string) {
    const { error } = await supabase
      .from('fare_rates')
      .delete()
      .eq('country_code', code.toLowerCase())
      .eq('vehicle_category', category)
      .eq('state_or_region', stateName);

    if (error) {
      toast.error(`Failed to reset ${stateName}`);
      return;
    }

    setSelectedCountries(prev =>
      prev.map(c =>
        c.code === code
          ? {
              ...c,
              categories: {
                ...c.categories,
                [category]: {
                  ...c.categories[category],
                  states: c.categories[category].states.map(s =>
                    s.name === stateName
                      ? { ...s, vipAmount: c.categories[category].baseFare, inherited: true }
                      : s
                  ),
                },
              },
            }
          : c
      )
    );
  }

  function toggleExpand(code: string) {
    setSelectedCountries(prev =>
      prev.map(c => c.code === code ? { ...c, expanded: !c.expanded } : c)
    );
  }

  const filteredCountries = useMemo(() => {
    const selectedCodes = new Set(selectedCountries.map(c => c.code));
    return COUNTRIES.filter(
      c =>
        !selectedCodes.has(c.code) &&
        (c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          c.code.toLowerCase().includes(searchQuery.toLowerCase()))
    );
  }, [searchQuery, selectedCountries]);

  const totalRegions = selectedCountries.reduce((sum, c) => sum + c.categories[c.activeCategory].states.length, 0);
  const customRegions = selectedCountries.reduce(
    (sum, c) => sum + PRICING_CATEGORIES.reduce(
      (catSum, cat) => catSum + c.categories[cat].states.filter(s => !s.inherited).length,
      0
    ),
    0
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      
      {/* Page Header */}
      <div className="admin-page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Tariffs & Regional Rates</h1>
          <p>Global baseline fares, distance metering, and localized regional tariff overrides</p>
        </div>
        <div className="admin-page-header-actions">
          <button className="admin-btn admin-btn-outline" onClick={loadCountries} title="Refresh rates">
            <RotateCw size={14} /> Refresh
          </button>
          <button onClick={() => setShowModal(true)} className="admin-btn">
            <Plus size={15} /> Add Operating Jurisdiction
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="admin-kpi-summary-grid">
        <div className="admin-kpi-card">
          <div>
            <span className="admin-kpi-label">Configured Jurisdictions</span>
            <div className="admin-kpi-value">{selectedCountries.length}</div>
          </div>
          <div className="admin-kpi-icon" style={{ background: 'rgba(234, 179, 8, 0.08)', color: 'var(--admin-primary)', borderColor: 'rgba(234, 179, 8, 0.2)' }}>
            <Globe size={18} />
          </div>
        </div>

        <div className="admin-kpi-card">
          <div>
            <span className="admin-kpi-label">Regions & States Covered</span>
            <div className="admin-kpi-value">{totalRegions.toLocaleString()}</div>
          </div>
          <div className="admin-kpi-icon" style={{ background: 'rgba(59, 130, 246, 0.08)', color: 'var(--admin-info)', borderColor: 'rgba(59, 130, 246, 0.2)' }}>
            <MapPin size={18} />
          </div>
        </div>

        <div className="admin-kpi-card">
          <div>
            <span className="admin-kpi-label">Active Base Rates</span>
            <div className="admin-kpi-value">{selectedCountries.filter(c => c.categories[c.activeCategory].baseFare > 0).length}</div>
          </div>
          <div className="admin-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.08)', color: 'var(--admin-success)', borderColor: 'rgba(16, 185, 129, 0.2)' }}>
            <DollarSign size={18} />
          </div>
        </div>

        <div className="admin-kpi-card">
          <div>
            <span className="admin-kpi-label">Regional Custom Overrides</span>
            <div className="admin-kpi-value">{customRegions}</div>
          </div>
          <div className="admin-kpi-icon" style={{ background: 'rgba(245, 158, 11, 0.08)', color: 'var(--admin-warning)', borderColor: 'rgba(245, 158, 11, 0.2)' }}>
            <TrendingUp size={18} />
          </div>
        </div>
      </div>

      {/* Minimum Chauffeur Tip Setting */}
      <div
        className="admin-card"
        style={{
          marginBottom: '1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div
            className="admin-kpi-icon"
            style={{
              background: 'rgba(234, 179, 8, 0.08)',
              color: 'var(--admin-primary)',
              borderColor: 'rgba(234, 179, 8, 0.2)',
            }}
          >
            <Percent size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.95rem', color: '#fff' }}>
              Minimum Chauffeur Tip (%)
            </div>
            <div style={{ fontSize: '0.78rem', color: '#a1a1aa' }}>
              Lowest gratuity percentage enforced at checkout in the mobile app (default 10%).
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: '#18181c',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 10,
              padding: '0.4rem 0.75rem',
            }}
          >
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={minTipPercent}
              onChange={(e) => setMinTipPercent(e.target.value)}
              style={{
                width: 60,
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: '#fff',
                fontSize: '0.9rem',
                fontWeight: 600,
                textAlign: 'right',
              }}
            />
            <span style={{ color: '#a1a1aa', fontSize: '0.85rem', fontWeight: 600 }}>%</span>
          </div>
          <button
            type="button"
            className="admin-btn"
            disabled={savingTip}
            onClick={saveMinTipSetting}
          >
            {savingTip ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="admin-card" style={{ padding: '3.5rem', textAlign: 'center', color: '#a1a1aa' }}>
          <RotateCw size={24} className="admin-spin" style={{ margin: '0 auto 0.75rem', display: 'block', color: 'var(--admin-primary)' }} />
          Loading regional rate tables...
        </div>
      ) : error ? (
        <div className="admin-card" style={{ padding: '3.5rem', textAlign: 'center' }}>
          <p style={{ color: '#ef4444', marginBottom: '1rem', fontSize: '0.9rem' }}>{error}</p>
          <button className="admin-btn" onClick={loadCountries}>Try Again</button>
        </div>
      ) : selectedCountries.length === 0 ? (
        <div className="admin-card" style={{ padding: '4rem 2rem', textAlign: 'center' }}>
          <Globe size={40} style={{ color: '#52525b', margin: '0 auto 1rem', display: 'block' }} />
          <h3 style={{ margin: '0 0 0.5rem', color: '#fff' }}>No Jurisdictions Configured</h3>
          <p style={{ color: '#a1a1aa', fontSize: '0.85rem', margin: '0 0 1.5rem' }}>
            Add your initial operating territory to set up base fares and kilometer metering rates.
          </p>
          <button onClick={() => setShowModal(true)} className="admin-btn">
            <Plus size={15} /> Add Jurisdiction
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {selectedCountries.map(country => (
            <div 
              key={country.code} 
              className="admin-card"
              style={{ padding: 0, overflow: 'hidden' }}
            >
              {/* Country Card Header */}
              <div 
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'space-between', 
                  padding: '1.15rem 1.35rem', 
                  cursor: 'pointer',
                  borderBottom: country.expanded ? '1px solid rgba(255,255,255,0.06)' : 'none'
                }}
                onClick={() => toggleExpand(country.code)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                  <span style={{ fontSize: '1.75rem', lineHeight: 1 }}>{country.flag}</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#fff' }}>{country.name}</div>
                    <div style={{ fontSize: '0.72rem', color: '#71717a' }}>
                      ISO Code: {country.code} · {country.categories[country.activeCategory].states.length} Regional Territories
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                  {/* Base Fare Pill */}
                  <div style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: 6, 
                    background: '#18181c', 
                    border: '1px solid rgba(255,255,255,0.1)', 
                    padding: '0.35rem 0.75rem', 
                    borderRadius: 8 
                  }}>
                    <span style={{ fontSize: '0.68rem', color: '#a1a1aa', fontWeight: 600, textTransform: 'uppercase' }}>{country.activeCategory} Base</span>
                    <span style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', fontVariantNumeric: 'tabular-nums' }}>
                      {country.currencySymbol}{country.categories[country.activeCategory].baseFare.toFixed(2)}
                    </span>
                  </div>

                  <InlineConfirmButton
                    label={<X size={14} />}
                    confirmLabel="Remove?"
                    className="admin-icon-btn"
                    confirmClassName="admin-btn admin-btn-danger"
                    style={{ width: 30, height: 30, color: '#ef4444' }}
                    title="Remove territory"
                    onConfirm={() => removeCountry(country.code)}
                  />

                  <div style={{ color: '#71717a', transition: 'transform 0.2s', transform: country.expanded ? 'rotate(180deg)' : 'none' }}>
                    <ChevronDown size={18} />
                  </div>
                </div>
              </div>

              {/* Accordion Rates Body */}
              {country.expanded && (() => {
                const activeCat = country.activeCategory;
                const catRates = country.categories[activeCat];
                return (
                <div style={{ padding: '1.35rem', background: '#0e0e11' }}>
                  {/* Vehicle Category Tabs (Sedans, SUVs, Vans; Buses hidden) */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: '1.25rem' }}>
                    {PRICING_CATEGORIES.map(cat => {
                      const isActive = cat === activeCat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCountryActiveCategory(country.code, cat)}
                          style={{
                            padding: '0.45rem 1rem',
                            borderRadius: 9999,
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            border: isActive ? '1px solid #F4C522' : '1px solid rgba(255,255,255,0.1)',
                            background: isActive ? 'rgba(244,197,34,0.14)' : '#121215',
                            color: isActive ? '#F4C522' : '#a1a1aa',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>

                  {/* Base Rates Form Grid */}
                  <div style={{ marginBottom: '1.5rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <DollarSign size={13} color="var(--admin-primary)" />
                      {activeCat} Tariff Parameters ({country.currencySymbol} - {getCurrency(country.code).code})
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem' }}>
                      
                      {/* Base Fare */}
                      <div style={{ background: '#121215', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: '0.85rem' }}>
                        <label style={{ display: 'block', fontSize: '0.7rem', color: '#71717a', fontWeight: 600, textTransform: 'uppercase', marginBottom: 4 }}>
                          Base Journey Fare
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ color: '#71717a', fontWeight: 600 }}>{country.currencySymbol}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={getDraftValue(`${country.code}|${activeCat}|baseFare`, catRates.baseFare)}
                            onChange={e => setDraftValue(`${country.code}|${activeCat}|baseFare`, e.target.value)}
                            onBlur={() => commitCategoryDraft(country.code, activeCat, 'baseFare', catRates)}
                            className="admin-input"
                            style={{ fontWeight: 700, fontSize: '0.95rem' }}
                          />
                        </div>
                      </div>

                      {/* Per KM Rate */}
                      <div style={{ background: '#121215', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: '0.85rem' }}>
                        <label style={{ display: 'block', fontSize: '0.7rem', color: '#71717a', fontWeight: 600, textTransform: 'uppercase', marginBottom: 4 }}>
                          Distance Rate (Per KM)
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ color: '#71717a', fontWeight: 600 }}>{country.currencySymbol}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={getDraftValue(`${country.code}|${activeCat}|perKmRate`, catRates.perKmRate)}
                            onChange={e => setDraftValue(`${country.code}|${activeCat}|perKmRate`, e.target.value)}
                            onBlur={() => commitCategoryDraft(country.code, activeCat, 'perKmRate', catRates)}
                            className="admin-input"
                            style={{ fontWeight: 700, fontSize: '0.95rem' }}
                          />
                        </div>
                      </div>

                      {/* Per Minute Rate */}
                      <div style={{ background: '#121215', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: '0.85rem' }}>
                        <label style={{ display: 'block', fontSize: '0.7rem', color: '#71717a', fontWeight: 600, textTransform: 'uppercase', marginBottom: 4 }}>
                          Transit Time Rate (Per Min)
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ color: '#71717a', fontWeight: 600 }}>{country.currencySymbol}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={getDraftValue(`${country.code}|${activeCat}|perMinuteRate`, catRates.perMinuteRate)}
                            onChange={e => setDraftValue(`${country.code}|${activeCat}|perMinuteRate`, e.target.value)}
                            onBlur={() => commitCategoryDraft(country.code, activeCat, 'perMinuteRate', catRates)}
                            className="admin-input"
                            style={{ fontWeight: 700, fontSize: '0.95rem' }}
                          />
                        </div>
                      </div>

                    </div>
                  </div>

                  {/* Regional State Overrides List */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <MapPin size={13} color="var(--admin-info)" />
                        {activeCat} Regional Overrides ({catRates.states.length} Subdivisions)
                      </span>
                      <span style={{ fontSize: '0.7rem', color: '#52525b' }}>
                        Unset regions inherit country {activeCat} base fare automatically
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.6rem', maxHeight: '360px', overflowY: 'auto', paddingRight: 4 }}>
                      {[...catRates.states].sort((a, b) => a.name.localeCompare(b.name)).map(state => (
                        <div 
                          key={state.name}
                          style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            justifyContent: 'space-between', 
                            padding: '0.65rem 0.85rem', 
                            background: '#121215', 
                            border: '1px solid rgba(255,255,255,0.05)', 
                            borderRadius: 8 
                          }}
                        >
                          <span style={{ fontSize: '0.82rem', fontWeight: 500, color: '#fff' }}>{state.name}</span>
                          
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {state.inherited ? (
                              <span style={{ fontSize: '0.68rem', color: '#71717a', background: 'rgba(255,255,255,0.03)', padding: '2px 6px', borderRadius: 4 }}>
                                auto · {country.currencySymbol}{state.vipAmount.toFixed(2)}
                              </span>
                            ) : (
                              <button
                                className="admin-icon-btn"
                                style={{ width: 22, height: 22 }}
                                onClick={() => resetStateToInherit(country.code, activeCat, state.name)}
                                title="Reset to country default"
                              >
                                <RotateCcw size={11} />
                              </button>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: 85 }}>
                              <span style={{ fontSize: '0.75rem', color: '#71717a' }}>{country.currencySymbol}</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={getDraftValue(`${country.code}|${activeCat}|state|${state.name}`, state.vipAmount)}
                                onChange={e => setDraftValue(`${country.code}|${activeCat}|state|${state.name}`, e.target.value)}
                                onBlur={() => commitStateDraft(country.code, activeCat, state.name)}
                                className="admin-input"
                                style={{ padding: '3px 6px', fontSize: '0.8rem', textAlign: 'right' }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                </div>
                );
              })()}
            </div>
          ))}
        </div>
      )}

      {/* Add Jurisdiction Slide-Over Drawer (Zero Modal) */}
      <AdminDrawer
        isOpen={showModal}
        onClose={() => { setShowModal(false); setSearchQuery(''); }}
        width={520}
        title="Add Operating Jurisdiction"
        subtitle={`${filteredCountries.length} countries available for platform provisioning`}
        footer={
          <button 
            type="button"
            className="drawer-btn-outline" 
            onClick={() => { setShowModal(false); setSearchQuery(''); }}
          >
            Close
          </button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Search */}
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: '#71717A' }} />
            <input
              type="text"
              placeholder="Search jurisdiction by country name or code..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="drawer-input"
              style={{ paddingLeft: '2.5rem' }}
              autoFocus
            />
          </div>

          {modalError && (
            <div style={{ color: '#EF4444', fontSize: '0.8rem', padding: '0.5rem 0.75rem', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.25)', borderRadius: 8 }}>{modalError}</div>
          )}

          {/* Country Picker List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '60vh', overflowY: 'auto' }}>
            {filteredCountries.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#71717A', fontSize: '0.85rem' }}>
                {searchQuery ? 'No countries match your search.' : 'All supported territories are already configured.'}
              </div>
            ) : (
              filteredCountries.map(c => (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => addCountry(c.code)}
                  disabled={adding}
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'space-between', 
                    padding: '0.85rem 1.15rem', 
                    background: '#18181b', 
                    border: '1px solid #27272A', 
                    borderRadius: 12, 
                    color: '#fff', 
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'rgba(234, 179, 8, 0.4)';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = '#27272A';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: '1.35rem' }}>{c.flag}</span>
                    <span style={{ fontWeight: 600, fontSize: '0.88rem', color: '#FFFFFF' }}>{c.name}</span>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: '#EAB308', background: 'rgba(234, 179, 8, 0.1)', padding: '2px 8px', borderRadius: 9999, border: '1px solid rgba(234, 179, 8, 0.2)', fontFamily: 'monospace', fontWeight: 600 }}>{c.code}</span>
                </button>
              ))
            )}
          </div>
        </div>
      </AdminDrawer>

    </div>
  );
}

