import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Info,
  LogOut,
  Plane,
  Plus,
  ShieldCheck,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import LocationAutocompleteInput from '../components/LocationAutocompleteInput';
import InteractiveMapPicker from '../components/InteractiveMapPicker';
import StripeCardHoldPanel, { type StripeCardHoldHandle } from '../components/StripeCardHoldPanel';
import type { LocationSuggestion } from '../services/locationService';
import { extractAirportCode, isAirportAddress } from '../services/airportDetection';
import {
  EXPERIENCE_CATEGORIES,
  getAllFleetCarsWithChauffeurStatus,
  getCategoryFareRates,
  getMinTipPercentage,
  type CategoryFareRate,
  type FleetCategoryTier,
  type FleetVehicleItem,
} from '../services/fleetService';

type BookingStep = 'book' | 'airport' | 'experience' | 'category-cars' | 'confirm' | 'success';
type RideServiceType = 'One way' | 'Round trip' | 'By-the-hour' | 'Event' | 'Out of state';

const RIDE_SERVICES: { type: RideServiceType; subtitle: string }[] = [
  { type: 'One way', subtitle: 'Point A to Point B direct luxury transit.' },
  { type: 'Round trip', subtitle: 'Two-way ride with scheduled return pickup.' },
  { type: 'By-the-hour', subtitle: 'Dedicated chauffeur at your disposal.' },
  { type: 'Event', subtitle: 'Tailored VIP transport for galas & weddings.' },
  { type: 'Out of state', subtitle: 'Long-distance executive intercity travel.' },
];

const EVENT_TYPES = [
  'Wedding',
  'Corporate Event / Gala',
  'Concert & Festival',
  'Sports Event',
  'Private Party',
  'Other',
];

const ARRIVAL_BUFFERS = [15, 30, 45, 60, 90];

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function BookingAppPage() {
  const navigate = useNavigate();
  const { user, profile, loading: authLoading, signOut } = useAuth();
  const toast = useToast();

  useEffect(() => {
    if (authLoading || !user) return;
    const isDriverOrAffiliate =
      profile?.role === 'chauffeur' ||
      profile?.is_affiliate ||
      user.user_metadata?.role === 'Chauffeur' ||
      user.user_metadata?.role === 'Affiliate';
    if (isDriverOrAffiliate) {
      navigate('/driver', { replace: true });
    }
  }, [authLoading, user, profile, navigate]);

  // Step state
  const [step, setStep] = useState<BookingStep>('book');
  const [showAccountMenu, setShowAccountMenu] = useState(false);

  // Step 1: Book a ride
  const [rideType, setRideType] = useState<RideServiceType>('One way');
  const [showRideTypeSheet, setShowRideTypeSheet] = useState(false);
  const [byTheHourDuration, setByTheHourDuration] = useState(2);
  const [selectedEventType, setSelectedEventType] = useState('Wedding');
  const [customEvent, setCustomEvent] = useState('');
  const [showEventSheet, setShowEventSheet] = useState(false);

  const [pickupQuery, setPickupQuery] = useState('');
  const [dropoffQuery, setDropoffQuery] = useState('');
  const [pickupLocation, setPickupLocation] = useState<LocationSuggestion | null>(null);
  const [dropoffLocation, setDropoffLocation] = useState<LocationSuggestion | null>(null);
  const [rightPanelMode, setRightPanelMode] = useState<'overview' | 'map'>('overview');
  const [mapPickingField, setMapPickingField] = useState<'pickup' | 'dropoff'>('pickup');

  const todayIso = new Date().toLocaleDateString('en-CA');
  const [rideDate, setRideDate] = useState(todayIso);
  const [rideTime, setRideTime] = useState('20:05');
  const [returnDate, setReturnDate] = useState(todayIso);
  const [returnTime, setReturnTime] = useState('22:00');

  // Step 1B: Auto Airport Transfer
  const [airportType, setAirportType] = useState<'dropoff' | 'pickup'>('dropoff');
  const [airportCode, setAirportCode] = useState('IND');
  const [pickupByFlightArrival, setPickupByFlightArrival] = useState(true);
  const [flightNumber, setFlightNumber] = useState('');
  const [arrivalBuffer, setArrivalBuffer] = useState(45);
  const [showVipProtocolSheet, setShowVipProtocolSheet] = useState(false);

  // Step 2: Your experience / Category cars
  const [fleetCars, setFleetCars] = useState<FleetVehicleItem[]>([]);
  const [categoryRates, setCategoryRates] = useState<Record<string, CategoryFareRate>>({});
  const [loadingFleet, setLoadingFleet] = useState(false);
  const [selectedTier, setSelectedTier] = useState<FleetCategoryTier>(EXPERIENCE_CATEGORIES[0]);
  const [selectedCar, setSelectedCar] = useState<FleetVehicleItem | null>(null);

  // Step 3: Confirm reservation
  const [minTipPercent, setMinTipPercent] = useState(10);
  const [selectedTipPercent, setSelectedTipPercent] = useState(10);
  const [isCustomTip, setIsCustomTip] = useState(false);
  const [customTipText, setCustomTipText] = useState('');
  const [pickupNotes, setPickupNotes] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [showNotesSheet, setShowNotesSheet] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [showOfferSheet, setShowOfferSheet] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [showGuestSheet, setShowGuestSheet] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmedRideId, setConfirmedRideId] = useState<string | null>(null);
  const cardHoldRef = useRef<StripeCardHoldHandle | null>(null);
  const [cardComplete, setCardComplete] = useState(false);
  const [cardError, setCardError] = useState<string | undefined>(undefined);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('kenick_booking_draft');
      if (saved) {
        const d = JSON.parse(saved);
        if (d.pickupQuery) setPickupQuery(d.pickupQuery);
        if (d.dropoffQuery) setDropoffQuery(d.dropoffQuery);
        if (d.pickupLocation) setPickupLocation(d.pickupLocation);
        if (d.dropoffLocation) setDropoffLocation(d.dropoffLocation);
        if (d.rideDate) setRideDate(d.rideDate);
        if (d.rideTime) setRideTime(d.rideTime);
        if (d.rideType) setRideType(d.rideType);
        if (typeof d.byTheHourDuration === 'number') setByTheHourDuration(d.byTheHourDuration);
        if (d.returnDate) setReturnDate(d.returnDate);
        if (d.returnTime) setReturnTime(d.returnTime);
        if (d.selectedEventType) setSelectedEventType(d.selectedEventType);
        if (d.customEvent) setCustomEvent(d.customEvent);
        if (d.airportType) setAirportType(d.airportType);
        if (d.airportCode) setAirportCode(d.airportCode);
        if (typeof d.pickupByFlightArrival === 'boolean') setPickupByFlightArrival(d.pickupByFlightArrival);
        if (d.flightNumber) setFlightNumber(d.flightNumber);
        if (typeof d.arrivalBuffer === 'number') setArrivalBuffer(d.arrivalBuffer);
        if (d.selectedTierName) {
          const matchedTier = EXPERIENCE_CATEGORIES.find((t) => t.name === d.selectedTierName);
          if (matchedTier) setSelectedTier(matchedTier);
        }
        if (d.selectedCar) setSelectedCar(d.selectedCar);
        if (typeof d.selectedTipPercent === 'number') setSelectedTipPercent(d.selectedTipPercent);
        if (typeof d.isCustomTip === 'boolean') setIsCustomTip(d.isCustomTip);
        if (d.customTipText) setCustomTipText(d.customTipText);
        if (d.pickupNotes) setPickupNotes(d.pickupNotes);
        if (d.referenceCode) setReferenceCode(d.referenceCode);
        if (d.promoCode) setPromoCode(d.promoCode);
        if (d.guestName) setGuestName(d.guestName);
        if (d.guestPhone) setGuestPhone(d.guestPhone);
        if (d.step && d.step !== 'success') setStep(d.step);
        sessionStorage.removeItem('kenick_booking_draft');
      }
    } catch {
      // ignore storage errors
    }

    getMinTipPercentage().then((minPct) => {
      setMinTipPercent(minPct);
      setSelectedTipPercent((prev) => (prev < minPct ? minPct : prev));
    });
    getCategoryFareRates('US').then(setCategoryRates).catch(() => {});
  }, []);

  useEffect(() => {
    if ((step === 'experience' || step === 'category-cars' || step === 'confirm') && fleetCars.length === 0) {
      setLoadingFleet(true);
      getAllFleetCarsWithChauffeurStatus()
        .then((cars) => setFleetCars(cars))
        .catch(() => toast.error('Failed to load fleet vehicles. Please try again.'))
        .finally(() => setLoadingFleet(false));
    }
  }, [step, fleetCars.length, toast]);

  useEffect(() => {
    if (step !== 'confirm') {
      setCardComplete(false);
      setCardError(undefined);
    }
  }, [step]);

  const baseFare = useMemo(() => {
    if (rideType === 'By-the-hour') {
      return Number((70.735 * byTheHourDuration).toFixed(2));
    }
    if (pickupLocation && dropoffLocation) {
      const km = Math.max(5, haversineKm(pickupLocation.lat, pickupLocation.lng, dropoffLocation.lat, dropoffLocation.lng));
      const multiplier = rideType === 'Round trip' ? 1.85 : 1.0;
      return Number(((25 + km * 2.4) * multiplier).toFixed(2));
    }
    return 141.47;
  }, [rideType, byTheHourDuration, pickupLocation, dropoffLocation]);

  const computeTierFare = useCallback(
    (tier: FleetCategoryTier) => {
      if (rideType === 'By-the-hour') {
        return Number((baseFare * tier.priceMultiplier).toFixed(2));
      }
      const catRate = tier.name !== 'Buses' ? categoryRates[tier.name] : undefined;
      if (catRate && pickupLocation && dropoffLocation) {
        const km = Math.max(5, haversineKm(pickupLocation.lat, pickupLocation.lng, dropoffLocation.lat, dropoffLocation.lng));
        const multiplier = rideType === 'Round trip' ? 1.85 : 1.0;
        return Number(((catRate.baseFare + km * catRate.perKmRate) * multiplier).toFixed(2));
      }
      return Number((baseFare * tier.priceMultiplier).toFixed(2));
    },
    [rideType, baseFare, categoryRates, pickupLocation, dropoffLocation]
  );

  const isBusBooking = selectedTier.name === 'Buses';
  const tierFare = useMemo(
    () => (isBusBooking ? 0 : computeTierFare(selectedTier)),
    [isBusBooking, computeTierFare, selectedTier]
  );

  const minTipAmount = useMemo(
    () => Number(((tierFare * minTipPercent) / 100).toFixed(2)),
    [tierFare, minTipPercent]
  );

  const selectedTipAmount = useMemo(() => {
    if (isCustomTip) {
      const parsed = parseFloat(customTipText);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
    return Number(((tierFare * selectedTipPercent) / 100).toFixed(2));
  }, [isCustomTip, customTipText, tierFare, selectedTipPercent]);

  const isTipValid = selectedTipAmount + 0.005 >= minTipAmount;
  const totalWithTip = Number((tierFare + selectedTipAmount).toFixed(2));

  const availableCategories = useMemo(
    () =>
      EXPERIENCE_CATEGORIES.filter((tier) =>
        fleetCars.some((c) => c.category === tier.name)
      ),
    [fleetCars]
  );

  const canContinueStep1 =
    Boolean(pickupQuery.trim()) &&
    (rideType === 'By-the-hour' || Boolean(dropoffQuery.trim()));

  const getStep1CtaText = () => {
    if (!pickupQuery.trim()) return 'Enter pickup location';
    if (rideType !== 'By-the-hour' && !dropoffQuery.trim()) return 'Enter destination';
    switch (rideType) {
      case 'By-the-hour':
        return `Select ${byTheHourDuration}-hour ride`;
      case 'Round trip':
        return 'Continue Round Trip';
      case 'Event':
        return `Continue for ${selectedEventType === 'Other' && customEvent.trim() ? customEvent.trim() : selectedEventType}`;
      case 'Out of state':
        return 'Continue Out of State';
      case 'One way':
      default:
        return 'Continue';
    }
  };

  const validateSchedule = (): boolean => {
    const scheduledCheck = new Date(`${rideDate}T${rideTime}:00`);
    if (Number.isNaN(scheduledCheck.getTime()) || scheduledCheck.getTime() < Date.now() - 5 * 60 * 1000) {
      toast.error('Please select a pickup date and time in the future');
      return false;
    }
    if (rideType === 'Round trip') {
      const returnCheck = new Date(`${returnDate}T${returnTime}:00`);
      if (Number.isNaN(returnCheck.getTime()) || returnCheck.getTime() <= scheduledCheck.getTime()) {
        toast.error('Return date and time must be after pickup date and time');
        return false;
      }
    }
    return true;
  };

  const handleStep1Continue = () => {
    if (!canContinueStep1) return;
    if (!pickupLocation || (pickupLocation.lat === 0 && pickupLocation.lng === 0)) {
      toast.error('Please select a valid pickup address from suggestions or the map');
      return;
    }
    if (rideType !== 'By-the-hour' && (!dropoffLocation || (dropoffLocation.lat === 0 && dropoffLocation.lng === 0))) {
      toast.error('Please select a valid destination from suggestions or the map');
      return;
    }
    if (!validateSchedule()) return;
    if (rideType !== 'By-the-hour') {
      if (isAirportAddress(dropoffQuery)) {
        setAirportType('dropoff');
        setAirportCode(extractAirportCode(dropoffQuery));
        setStep('airport');
        return;
      }
      if (isAirportAddress(pickupQuery)) {
        setAirportType('pickup');
        setAirportCode(extractAirportCode(pickupQuery));
        setStep('airport');
        return;
      }
    }
    setStep('experience');
  };

  const handleBookNow = async () => {
    if (!user) {
      try {
        sessionStorage.setItem(
          'kenick_booking_draft',
          JSON.stringify({
            pickupQuery,
            dropoffQuery,
            pickupLocation,
            dropoffLocation,
            rideDate,
            rideTime,
            rideType,
            byTheHourDuration,
            returnDate,
            returnTime,
            selectedEventType,
            customEvent,
            airportType,
            airportCode,
            pickupByFlightArrival,
            flightNumber,
            arrivalBuffer,
            selectedTierName: selectedTier.name,
            selectedCar,
            selectedTipPercent,
            isCustomTip,
            customTipText,
            pickupNotes,
            referenceCode,
            promoCode,
            guestName,
            guestPhone,
            step,
          })
        );
      } catch {
        // ignore
      }
      toast.info('Please sign in to complete your reservation');
      navigate('/auth', { state: { from: '/' } });
      return;
    }
    if (!pickupLocation || (pickupLocation.lat === 0 && pickupLocation.lng === 0)) {
      toast.error('Please select a valid pickup address');
      setStep('book');
      return;
    }
    if (rideType !== 'By-the-hour' && (!dropoffLocation || (dropoffLocation.lat === 0 && dropoffLocation.lng === 0))) {
      toast.error('Please select a valid destination');
      setStep('book');
      return;
    }
    if (!isBusBooking && !isTipValid) {
      toast.error(`Minimum chauffeur gratuity is ${minTipPercent}% ($${minTipAmount.toFixed(2)})`);
      return;
    }
    if (!isBusBooking && (!cardComplete || !cardHoldRef.current)) {
      toast.error(cardError || 'Please enter valid card details to authorize your reservation');
      return;
    }
    setSubmitting(true);
    let createdRideId: string | null = null;
    try {
      const notes: string[] = [];
      if (isAirportAddress(pickupQuery) || isAirportAddress(dropoffQuery)) {
        const label = airportType === 'dropoff' ? 'Airport Drop-off' : 'Airport Pickup';
        notes.push(
          `[${label} ${airportCode}: Flight: ${flightNumber.trim() || 'N/A'}${
            airportType === 'pickup' && pickupByFlightArrival ? ` (+${arrivalBuffer}m after landing)` : ''
          }]`
        );
      }
      if (rideType === 'Round trip') {
        notes.push(`Return: ${returnDate} ${returnTime}`);
      } else if (rideType === 'Event') {
        notes.push(`Event: ${selectedEventType === 'Other' && customEvent.trim() ? customEvent.trim() : selectedEventType}`);
      } else if (rideType === 'By-the-hour') {
        notes.push(`Hourly: ${byTheHourDuration}h`);
      }
      if (guestName.trim()) {
        notes.push(`Passenger: ${guestName.trim()}${guestPhone.trim() ? ` (${guestPhone.trim()})` : ''}`);
      }
      if (pickupNotes.trim()) notes.push(`Pickup Note: ${pickupNotes.trim()}`);
      if (referenceCode.trim()) notes.push(`Ref: ${referenceCode.trim()}`);
      if (promoCode.trim()) notes.push(`Offer: ${promoCode.trim()}`);
      notes.push(`Fleet Category: ${selectedTier.name}`);
      if (selectedCar) notes.push(`Vehicle: ${selectedCar.make} ${selectedCar.model}`);
      notes.push(
        `Gratuity: $${selectedTipAmount.toFixed(2)} (${isCustomTip ? 'Custom' : `${selectedTipPercent}%`})`
      );

      const pLat = pickupLocation.lat;
      const pLng = pickupLocation.lng;
      const dLat = dropoffLocation?.lat ?? pickupLocation.lat;
      const dLng = dropoffLocation?.lng ?? pickupLocation.lng;
      const scheduledDate = new Date(`${rideDate}T${rideTime}:00`);
      const scheduledIso = scheduledDate.toISOString();
      const isImmediate = rideType === 'One way' && scheduledDate.getTime() - Date.now() <= 15 * 60 * 1000;
      const dbBookingType =
        rideType === 'Event' || rideType === 'Out of state'
          ? 'special'
          : isImmediate
          ? 'instant'
          : 'scheduled';

      const { data, error } = await supabase
        .from('ride_requests')
        .insert({
          passenger_id: user.id,
          pickup_location: `SRID=4326;POINT(${pLng} ${pLat})`,
          pickup_address: pickupQuery || 'Pickup Location',
          dropoff_location: `SRID=4326;POINT(${dLng} ${dLat})`,
          dropoff_address:
            rideType === 'By-the-hour' ? `Hourly Service (${byTheHourDuration}h)` : dropoffQuery || 'Destination',
          fare_amount: isBusBooking ? 0 : totalWithTip,
          type: dbBookingType,
          scheduled_time: scheduledIso,
          passenger_note: notes.join(' | '),
          status: 'pending',
          vehicle_category: selectedTier.name,
          quote_status: isBusBooking ? 'awaiting_quote' : 'none',
          expires_at: isBusBooking
            ? new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString()
            : new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          last_activity_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (error) throw error;
      createdRideId = data.id;

      if (!isBusBooking) {
        // 1. Create Stripe PaymentIntent (manual capture hold) via payments Edge Function
        const { data: payData, error: payFnError } = await supabase.functions.invoke('payments', {
          body: {
            action: 'process-ride-payment',
            data: {
              ride_id: data.id,
              user_id: user.id,
              amount: totalWithTip,
              currency: 'usd',
              payment_method_type: 'card',
            },
          },
        });

        if (payFnError || !payData?.payment_intent_client_secret) {
          throw new Error(payFnError?.message || payData?.error || 'Unable to initialize card authorization');
        }

        // 2. Confirm card hold with Stripe Elements
        const billingName = guestName.trim() || [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
        const holdResult = await cardHoldRef.current!.confirmCardHold(
          payData.payment_intent_client_secret,
          user.email || undefined,
          billingName || undefined
        );

        if (!holdResult.ok) {
          throw new Error(holdResult.error || 'Card authorization failed');
        }
      }

      const { error: confirmErr } = await supabase.functions.invoke('booking-confirmation', {
        body: { ride_request_id: data.id },
      });
      if (confirmErr) {
        console.warn('Confirmation dispatch warning:', confirmErr.message);
      }

      if (!isBusBooking && isImmediate) {
        const { error: matchErr } = await supabase.functions.invoke('matchmaker', {
          body: { ride_id: data.id, pickup_lat: pLat, pickup_lng: pLng },
        });
        if (matchErr) {
          console.warn('Matchmaker warning:', matchErr.message);
        }
      }

      setConfirmedRideId(data.id);
      setStep('success');
      toast.success(isBusBooking ? 'Bus reservation request sent to affiliates!' : 'Ride reserved & card authorized!');
    } catch (err: any) {
      if (createdRideId) {
        await supabase
          .from('ride_requests')
          .update({ status: 'cancelled' })
          .eq('id', createdRideId)
          .then(() => {});
      }
      toast.error(err?.message || 'Failed to complete reservation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBack = () => {
    if (step === 'airport') setStep('book');
    else if (step === 'experience') setStep('book');
    else if (step === 'category-cars') setStep('experience');
    else if (step === 'confirm') setStep('experience');
    else if (step === 'success') setStep('book');
  };

  const headerTitle =
    step === 'book'
      ? 'Book a ride'
      : step === 'airport'
      ? airportType === 'dropoff'
        ? 'Airport drop-off'
        : 'Airport pickup'
      : step === 'experience'
      ? 'Your experience'
      : step === 'category-cars'
      ? selectedTier.name
      : step === 'confirm'
      ? 'Confirm reservation'
      : 'Reservation confirmed';

  const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
  const metaName = (
    [user?.user_metadata?.first_name, user?.user_metadata?.last_name].filter(Boolean).join(' ').trim() ||
    String(user?.user_metadata?.full_name || user?.user_metadata?.name || '').trim()
  );
  const displayName = fullName || metaName || user?.email?.split('@')[0] || 'Account';
  const accountEmail = profile?.email || user?.email || '';

  return (
    <div className="kw-shell">
      {/* Top Bar */}
      <header className="kw-header">
        <div className="kw-header-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {step === 'book' ? (
              <img
                src="/Kenick-logo-favicon.png"
                alt="Kenick VIP"
                style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover' }}
              />
            ) : (
              <button type="button" className="kw-circle-btn" onClick={handleBack} aria-label="Back">
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <h1 className="kw-title">{headerTitle}</h1>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {step === 'airport' && (
              <button
                type="button"
                className="kw-circle-btn"
                onClick={() => setShowVipProtocolSheet(true)}
                aria-label="Airport VIP Protocol"
              >
                <Info size={18} />
              </button>
            )}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="kw-account-pill"
                onClick={() => (user ? setShowAccountMenu((v) => !v) : navigate('/auth'))}
              >
                <UserIcon size={15} style={{ color: 'var(--kw-gold)' }} />
                <span>{user ? displayName : 'Sign in'}</span>
              </button>

              {user && showAccountMenu && (
                <div
                  className="kw-card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 46,
                    width: 240,
                    padding: 8,
                    zIndex: 50,
                    boxShadow: '0 12px 32px rgba(0,0,0,0.6)',
                  }}
                >
                  <div style={{ padding: '8px 10px 10px', borderBottom: '1px solid var(--kw-border-subtle)', marginBottom: 4 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {displayName}
                    </div>
                    {accountEmail && (
                      <div style={{ fontSize: 12, color: 'var(--kw-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 2 }}>
                        {accountEmail}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setShowAccountMenu(false); navigate('/rides'); }}
                    style={menuItemStyle}
                  >
                    <Clock size={15} /> My rides
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowAccountMenu(false); navigate('/notifications'); }}
                    style={menuItemStyle}
                  >
                    <Bell size={15} /> Notifications
                  </button>
                  <div style={{ height: 1, background: 'var(--kw-border-subtle)', margin: '4px 0' }} />
                  <button
                    type="button"
                    onClick={() => { setShowAccountMenu(false); signOut(); }}
                    style={{ ...menuItemStyle, color: '#f87171' }}
                  >
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="kw-main">
        {/* Progress Step Chips */}
        {step !== 'success' && (
          <div className="kw-steps-bar">
            <span className={`kw-step-chip ${step === 'book' || step === 'airport' ? 'kw-step-chip--active' : 'kw-step-chip--done'}`}>
              1. Book a ride
            </span>
            <span
              className={`kw-step-chip ${
                step === 'experience' || step === 'category-cars'
                  ? 'kw-step-chip--active'
                  : step === 'confirm'
                  ? 'kw-step-chip--done'
                  : ''
              }`}
            >
              2. Your experience
            </span>
            <span className={`kw-step-chip ${step === 'confirm' ? 'kw-step-chip--active' : ''}`}>
              3. Confirm reservation
            </span>
          </div>
        )}

        {/* ── STEP 1: BOOK A RIDE (Responsive 2-Column Web App Layout) ── */}
        {step === 'book' && (
          <div className="kw-split-grid">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <button
                type="button"
                onClick={() => setShowRideTypeSheet(true)}
                className="kw-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div>
                  <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Ride service</div>
                  <div style={{ fontSize: 15.5, fontWeight: 500, color: '#fff', marginTop: 2 }}>
                    {rideType}
                  </div>
                </div>
                <ChevronDown size={20} style={{ color: 'var(--kw-gold)' }} />
              </button>

              <div className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <LocationAutocompleteInput
                  label="Pickup location"
                  placeholder="Enter pickup address or airport"
                  value={pickupQuery}
                  isPickup
                  isMapActive={rightPanelMode === 'map' && mapPickingField === 'pickup'}
                  onOpenMap={() => {
                    setMapPickingField('pickup');
                    setRightPanelMode((prev) =>
                      prev === 'map' && mapPickingField === 'pickup' ? 'overview' : 'map'
                    );
                  }}
                  onChangeText={(text) => {
                    setPickupQuery(text);
                    setPickupLocation(null);
                  }}
                  onSelectLocation={(loc) => {
                    setPickupLocation(loc);
                    setPickupQuery(loc.placeName);
                  }}
                  onClear={() => {
                    setPickupQuery('');
                    setPickupLocation(null);
                  }}
                />

                {rideType !== 'By-the-hour' && (
                  <LocationAutocompleteInput
                    label="Destination"
                    placeholder="Enter dropoff address or airport"
                    value={dropoffQuery}
                    isMapActive={rightPanelMode === 'map' && mapPickingField === 'dropoff'}
                    onOpenMap={() => {
                      setMapPickingField('dropoff');
                      setRightPanelMode((prev) =>
                        prev === 'map' && mapPickingField === 'dropoff' ? 'overview' : 'map'
                      );
                    }}
                    onChangeText={(text) => {
                      setDropoffQuery(text);
                      setDropoffLocation(null);
                    }}
                    onSelectLocation={(loc) => {
                      setDropoffLocation(loc);
                      setDropoffQuery(loc.placeName);
                    }}
                    onClear={() => {
                      setDropoffQuery('');
                      setDropoffLocation(null);
                    }}
                  />
                )}

                {rideType === 'By-the-hour' && (
                  <div className="kw-field-group">
                    <label className="kw-field-label">Duration (hours)</label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                      {[2, 3, 4, 6, 8, 12].map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => setByTheHourDuration(hrs)}
                          style={{
                            padding: '7px 14px',
                            borderRadius: 12,
                            border:
                              byTheHourDuration === hrs
                                ? '1.5px solid var(--kw-gold)'
                                : '1px solid var(--kw-border)',
                            background:
                              byTheHourDuration === hrs
                                ? 'var(--kw-gold-soft)'
                                : 'var(--kw-surface-elevated)',
                            color: byTheHourDuration === hrs ? 'var(--kw-gold)' : '#fff',
                            fontWeight: 600,
                            fontSize: 13,
                            cursor: 'pointer',
                          }}
                        >
                          {hrs}h
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {rideType === 'Event' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <button
                      type="button"
                      onClick={() => setShowEventSheet(true)}
                      className="kw-field-group"
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }}
                    >
                      <span className="kw-field-label">Event type</span>
                      <div className="kw-underline-wrap" style={{ justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 15, color: '#fff' }}>{selectedEventType}</span>
                        <ChevronDown size={18} style={{ color: 'var(--kw-text-muted)' }} />
                      </div>
                    </button>

                    {selectedEventType === 'Other' && (
                      <div className="kw-field-group">
                        <label className="kw-field-label">Describe your event</label>
                        <div className="kw-underline-wrap">
                          <input
                            className="kw-underline-input"
                            type="text"
                            placeholder="e.g., VIP Product Launch"
                            value={customEvent}
                            onChange={(e) => setCustomEvent(e.target.value)}
                          />
                          {customEvent && (
                            <button type="button" className="kw-clear-btn" onClick={() => setCustomEvent('')}>
                              <X size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                  <div className="kw-field-group">
                    <label className="kw-field-label">Date</label>
                    <div className="kw-underline-wrap">
                      <input
                        className="kw-underline-input"
                        type="date"
                        min={todayIso}
                        value={rideDate}
                        onChange={(e) => setRideDate(e.target.value)}
                        style={{ colorScheme: 'dark' }}
                      />
                    </div>
                  </div>
                  <div className="kw-field-group">
                    <label className="kw-field-label">Pickup time</label>
                    <div className="kw-underline-wrap">
                      <input
                        className="kw-underline-input"
                        type="time"
                        value={rideTime}
                        onChange={(e) => setRideTime(e.target.value)}
                        style={{ colorScheme: 'dark' }}
                      />
                    </div>
                  </div>
                </div>

                {rideType === 'Round trip' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                    <div className="kw-field-group">
                      <label className="kw-field-label">Return date</label>
                      <div className="kw-underline-wrap">
                        <input
                          className="kw-underline-input"
                          type="date"
                          min={rideDate}
                          value={returnDate}
                          onChange={(e) => setReturnDate(e.target.value)}
                          style={{ colorScheme: 'dark' }}
                        />
                      </div>
                    </div>
                    <div className="kw-field-group">
                      <label className="kw-field-label">Return time</label>
                      <div className="kw-underline-wrap">
                        <input
                          className="kw-underline-input"
                          type="time"
                          value={returnTime}
                          onChange={(e) => setReturnTime(e.target.value)}
                          style={{ colorScheme: 'dark' }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="kw-cta-panel">
                <button
                  type="button"
                  className="kw-primary-btn"
                  disabled={!canContinueStep1}
                  onClick={handleStep1Continue}
                >
                  {getStep1CtaText()}
                </button>
              </div>
            </div>

            {/* Right Column: Executive Ride Overview OR Interactive Map Picker */}
            {rightPanelMode === 'map' ? (
              <InteractiveMapPicker
                activeField={mapPickingField}
                pickupLocation={pickupLocation}
                dropoffLocation={dropoffLocation}
                onSwitchField={(field) => setMapPickingField(field)}
                onSelectFromMap={(field, loc) => {
                  if (field === 'pickup') {
                    setPickupLocation(loc);
                    setPickupQuery(loc.placeName);
                  } else {
                    setDropoffLocation(loc);
                    setDropoffQuery(loc.placeName);
                  }
                }}
                onClose={() => setRightPanelMode('overview')}
              />
            ) : (
              <aside className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--kw-gold)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  Kenick VIP Chauffeur
                </span>
                <ShieldCheck size={18} style={{ color: 'var(--kw-gold)' }} />
              </div>

              <div>
                <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 4 }}>
                  {rideType} Experience
                </div>
                <div style={{ fontSize: 13, color: 'var(--kw-text-muted)' }}>
                  {RIDE_SERVICES.find((s) => s.type === rideType)?.subtitle}
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--kw-border-subtle)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--kw-text-muted)' }}>Pickup</span>
                  <span style={{ fontWeight: 500, textAlign: 'right' }}>{pickupQuery || 'Not selected'}</span>
                </div>
                {rideType !== 'By-the-hour' && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--kw-text-muted)' }}>Destination</span>
                    <span style={{ fontWeight: 500, textAlign: 'right' }}>{dropoffQuery || 'Not selected'}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--kw-text-muted)' }}>Schedule</span>
                  <span style={{ fontWeight: 500 }}>{rideDate} • {rideTime}</span>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--kw-border-subtle)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, color: 'var(--kw-text-muted)' }}>
                <div>• Automatic airport transfer & flight monitoring</div>
                <div>• Live fleet availability with active chauffeur status</div>
                <div>• Instant email & SMS booking confirmations</div>
              </div>
            </aside>
            )}
          </div>
        )}

        {/* ── STEP 1B: AUTO AIRPORT TRANSFER ── */}
        {step === 'airport' && (
          <div className="kw-split-grid">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ fontSize: 14, color: 'var(--kw-text-muted)' }}>
                {airportType === 'dropoff'
                  ? `Your drop-off at ${airportCode}`
                  : `Your pickup from ${airportCode}`}
              </div>

              {airportType === 'pickup' && (
                <div
                  className="kw-card"
                  style={{
                    padding: 4,
                    borderRadius: 16,
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setPickupByFlightArrival(true)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      border: 'none',
                      cursor: 'pointer',
                      fontWeight: 600,
                      fontSize: 13.5,
                      background: pickupByFlightArrival ? 'var(--kw-gold)' : 'transparent',
                      color: pickupByFlightArrival ? '#111827' : 'var(--kw-text-muted)',
                    }}
                  >
                    By flight arrival
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickupByFlightArrival(false)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      border: 'none',
                      cursor: 'pointer',
                      fontWeight: 600,
                      fontSize: 13.5,
                      background: !pickupByFlightArrival ? 'var(--kw-gold)' : 'transparent',
                      color: !pickupByFlightArrival ? '#111827' : 'var(--kw-text-muted)',
                    }}
                  >
                    By time
                  </button>
                </div>
              )}

              <div className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className="kw-field-group">
                  <label className="kw-field-label">Date</label>
                  <div className="kw-underline-wrap">
                    <input
                      className="kw-underline-input"
                      type="date"
                      min={todayIso}
                      value={rideDate}
                      onChange={(e) => setRideDate(e.target.value)}
                      style={{ colorScheme: 'dark' }}
                    />
                  </div>
                </div>

                {(airportType === 'dropoff' || !pickupByFlightArrival) && (
                  <div className="kw-field-group">
                    <label className="kw-field-label">Pickup time</label>
                    <div className="kw-underline-wrap">
                      <input
                        className="kw-underline-input"
                        type="time"
                        value={rideTime}
                        onChange={(e) => setRideTime(e.target.value)}
                        style={{ colorScheme: 'dark' }}
                      />
                    </div>
                  </div>
                )}

                <div className="kw-field-group">
                  <label className="kw-field-label">
                    {airportType === 'dropoff' ? 'Flight number (optional)' : 'Flight number'}
                  </label>
                  <div className="kw-underline-wrap">
                    <Plane size={16} style={{ color: 'var(--kw-gold)', marginRight: 8, flexShrink: 0 }} />
                    <input
                      className="kw-underline-input"
                      type="text"
                      placeholder="e.g. BA 178"
                      value={flightNumber}
                      onChange={(e) => setFlightNumber(e.target.value.toUpperCase())}
                    />
                    {flightNumber && (
                      <button type="button" className="kw-clear-btn" onClick={() => setFlightNumber('')}>
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>

                {airportType === 'pickup' && pickupByFlightArrival && (
                  <div className="kw-field-group">
                    <label className="kw-field-label">Pickup time after flight lands</label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                      {ARRIVAL_BUFFERS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setArrivalBuffer(mins)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: 12,
                            border:
                              arrivalBuffer === mins
                                ? '1.5px solid var(--kw-gold)'
                                : '1px solid var(--kw-border)',
                            background:
                              arrivalBuffer === mins
                                ? 'var(--kw-gold-soft)'
                                : 'var(--kw-surface-elevated)',
                            color: arrivalBuffer === mins ? 'var(--kw-gold)' : '#fff',
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: 'pointer',
                          }}
                        >
                          {mins} min
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="kw-cta-panel">
                <button
                  type="button"
                  className="kw-primary-btn"
                  onClick={() => {
                    if (!validateSchedule()) return;
                    setStep('experience');
                  }}
                >
                  Continue
                </button>
              </div>
            </div>

            <aside className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--kw-gold)', fontWeight: 600 }}>
                <Plane size={18} />
                <span>Kenick Airport VIP Protocol</span>
              </div>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--kw-text-muted)', lineHeight: 1.6 }}>
                Our chauffeurs monitor live flight arrivals, adjust pickup times automatically for delays,
                and include complimentary airport wait time after landing so your transition is effortless.
              </p>
            </aside>
          </div>
        )}

        {/* ── STEP 2: YOUR EXPERIENCE (Responsive Grid) ── */}
        {step === 'experience' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {loadingFleet ? (
              <div className="kw-card" style={{ textAlign: 'center', padding: 48, color: 'var(--kw-text-muted)' }}>
                Loading Kenick VIP fleet...
              </div>
            ) : availableCategories.length === 0 ? (
              <div className="kw-card" style={{ textAlign: 'center', padding: 44 }}>
                <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 6 }}>No vehicles available</div>
                <div style={{ fontSize: 13.5, color: 'var(--kw-text-muted)' }}>
                  There are currently no vehicle categories with active fleet cars.
                </div>
              </div>
            ) : (
              <>
                <div className="kw-fleet-grid">
                  {availableCategories.map((tier) => {
                    const tierCars = fleetCars.filter((c) => c.category === tier.name);
                    const leadCar = tierCars[0];
                    const fare = computeTierFare(tier).toFixed(2);
                    const isSelected = selectedTier.name === tier.name;

                    return (
                      <div
                        key={tier.name}
                        className="kw-card"
                        style={{
                          padding: 0,
                          overflow: 'hidden',
                          border: isSelected ? '1.5px solid var(--kw-gold)' : '1px solid var(--kw-border-subtle)',
                          cursor: 'pointer',
                        }}
                        onClick={() => {
                          setSelectedTier(tier);
                          setSelectedCar(leadCar || null);
                        }}
                      >
                        <div
                          style={{
                            position: 'relative',
                            background: 'linear-gradient(180deg, rgba(234,179,8,0.12) 0%, #14171d 100%)',
                            padding: '48px 18px 12px',
                            minHeight: 180,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {leadCar && (
                            <div
                              style={{ position: 'absolute', top: 12, left: 14 }}
                              className={`kw-chauffeur-pill ${
                                leadCar.hasDriverAssigned
                                  ? 'kw-chauffeur-pill--active'
                                  : 'kw-chauffeur-pill--inactive'
                              }`}
                            >
                              <span
                                className="kw-dot"
                                style={{
                                  background: leadCar.hasDriverAssigned ? '#22c55e' : '#9ca3af',
                                }}
                              />
                              <span>
                                {leadCar.hasDriverAssigned ? 'Active chauffeur' : 'No active chauffeur'}
                              </span>
                            </div>
                          )}

                          {leadCar?.imageUrl ? (
                            <img
                              src={leadCar.imageUrl}
                              alt={leadCar.name}
                              style={{ maxHeight: 130, width: 'auto', maxWidth: '100%', objectFit: 'contain' }}
                            />
                          ) : (
                            <div style={{ color: 'var(--kw-text-muted)', fontSize: 13 }}>
                              {leadCar ? `${leadCar.make} ${leadCar.model}` : tier.name}
                            </div>
                          )}
                        </div>

                        <div style={{ padding: '14px 18px 16px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                            <span style={{ fontSize: 18, fontWeight: 600 }}>{tier.name}</span>
                            <span style={{ fontSize: tier.name === 'Buses' ? 14 : 18, fontWeight: 600, color: tier.name === 'Buses' ? 'var(--kw-gold)' : '#fff' }}>
                              {tier.name === 'Buses' ? 'Quote on request' : `$${fare}`}
                            </span>
                          </div>
                          {leadCar && (
                            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--kw-gold)', marginTop: 2 }}>
                              {leadCar.make} {leadCar.model} • {leadCar.year}
                            </div>
                          )}
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginTop: 10,
                              color: 'var(--kw-text-muted)',
                              fontSize: 13.5,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <Users size={16} /> {leadCar?.maxPassengers ?? tier.passengers}
                              </span>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <Briefcase size={15} /> {tier.luggage}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTier(tier);
                                setSelectedCar(leadCar || null);
                                setStep('category-cars');
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--kw-gold)',
                                fontSize: 13,
                                fontWeight: 500,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 2,
                                cursor: 'pointer',
                              }}
                            >
                              View {tierCars.length} {tierCars.length === 1 ? 'car' : 'cars'} <ChevronRight size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="kw-cta-panel" style={{ maxWidth: 420, marginLeft: 'auto', width: '100%' }}>
                  <button
                    type="button"
                    className="kw-primary-btn"
                    onClick={() => setStep('confirm')}
                  >
                    Select {selectedTier.name}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── STEP 2B: CATEGORY CARS ── */}
        {step === 'category-cars' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div className="kw-fleet-grid">
              {fleetCars
                .filter((c) => c.category === selectedTier.name)
                .map((car) => {
                  const isSel = selectedCar?.id === car.id;
                  return (
                    <div
                      key={car.id}
                      className="kw-card"
                      style={{
                        padding: 0,
                        overflow: 'hidden',
                        border: isSel ? '1.5px solid var(--kw-gold)' : '1px solid var(--kw-border-subtle)',
                        cursor: 'pointer',
                      }}
                      onClick={() => setSelectedCar(car)}
                    >
                      <div
                        style={{
                          position: 'relative',
                          background: 'linear-gradient(180deg, rgba(234,179,8,0.12) 0%, #14171d 100%)',
                          padding: '48px 18px 12px',
                          minHeight: 175,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <div
                          style={{ position: 'absolute', top: 12, left: 14 }}
                          className={`kw-chauffeur-pill ${
                            car.hasDriverAssigned
                              ? 'kw-chauffeur-pill--active'
                              : 'kw-chauffeur-pill--inactive'
                          }`}
                        >
                          <span
                            className="kw-dot"
                            style={{ background: car.hasDriverAssigned ? '#22c55e' : '#9ca3af' }}
                          />
                          <span>
                            {car.hasDriverAssigned ? 'Active chauffeur' : 'No active chauffeur'}
                          </span>
                        </div>
                        {car.imageUrl && (
                          <img
                            src={car.imageUrl}
                            alt={car.name}
                            style={{ maxHeight: 126, maxWidth: '100%', objectFit: 'contain' }}
                          />
                        )}
                      </div>
                      <div style={{ padding: '14px 18px 16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ fontSize: 17, fontWeight: 600 }}>{car.make} {car.model}</span>
                          <span style={{ fontSize: 16, fontWeight: 600 }}>
                            {isBusBooking ? 'Quote on request' : `$${tierFare.toFixed(2)}`}
                          </span>
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--kw-text-muted)', marginTop: 4 }}>
                          {car.year} • Max {car.maxPassengers ?? selectedTier.passengers} pax{car.features ? ` • ${car.features.replace(/\n/g, ' • ')}` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>

            <div className="kw-cta-panel" style={{ maxWidth: 420, marginLeft: 'auto', width: '100%' }}>
              <button
                type="button"
                className="kw-primary-btn"
                onClick={() => setStep('confirm')}
              >
                Continue with {selectedCar ? `${selectedCar.make} ${selectedCar.model}` : selectedTier.name}
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 3: CONFIRM RESERVATION (2-Column Web App Checkout) ── */}
        {step === 'confirm' && (
          <div className="kw-split-grid">
            {/* Left Column: Route Summary & Options */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 14, fontWeight: 500, color: '#fff' }}>
                    {rideDate} • {rideTime}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowGuestSheet(true)}
                    style={{
                      background: 'var(--kw-surface-elevated)',
                      border: '1px solid var(--kw-border)',
                      borderRadius: 999,
                      padding: '5px 12px',
                      color: '#fff',
                      fontSize: 12.5,
                      fontWeight: 500,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      cursor: 'pointer',
                    }}
                  >
                    <UserIcon size={13} style={{ color: 'var(--kw-gold)' }} />
                    {guestName.trim() ? guestName.split(' ')[0] : 'For myself'}
                    <ChevronDown size={14} />
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 600, color: '#fff' }}>{pickupQuery}</div>
                    <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Pickup</div>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--kw-gold)', textTransform: 'uppercase' }}>
                    {selectedTier.name}
                  </div>
                  <div style={{ flex: 1, textAlign: 'right' }}>
                    <div style={{ fontSize: 14.5, fontWeight: 600, color: '#fff' }}>
                      {rideType === 'By-the-hour' ? `${byTheHourDuration}h Hire` : dropoffQuery}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Destination</div>
                  </div>
                </div>
              </div>

              <div className="kw-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => setShowNotesSheet(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#fff',
                    fontSize: 14,
                    fontWeight: 500,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  <FileText size={16} style={{ color: pickupNotes ? 'var(--kw-gold)' : 'var(--kw-text-muted)' }} />
                  {pickupNotes ? 'Notes saved' : 'Pickup notes'}
                  <ChevronDown size={15} style={{ color: 'var(--kw-text-muted)' }} />
                </button>

                <button
                  type="button"
                  onClick={() => setShowOfferSheet(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#fff',
                    fontSize: 14,
                    fontWeight: 500,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  <Plus size={16} style={{ color: promoCode ? 'var(--kw-gold)' : 'var(--kw-text-muted)' }} />
                  {promoCode ? `Offer: ${promoCode}` : 'Apply offer'}
                </button>
              </div>
            </div>

            {/* Right Column: Fare, Gratuity & Book Now */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 16.5, fontWeight: 600 }}>{selectedTier.name}</span>
                  <span style={{ fontSize: isBusBooking ? 14 : 16.5, fontWeight: 600, color: isBusBooking ? 'var(--kw-gold)' : '#fff' }}>
                    {isBusBooking ? 'Affiliate Quote' : `$${tierFare.toFixed(2)}`}
                  </span>
                </div>

                {isBusBooking ? (
                  <div
                    style={{
                      padding: '14px',
                      borderRadius: 12,
                      background: 'var(--kw-gold-soft)',
                      border: '1px solid rgba(244, 197, 34, 0.35)',
                      fontSize: 13.5,
                      lineHeight: 1.55,
                      color: '#fff',
                    }}
                  >
                    <strong style={{ color: 'var(--kw-gold)', display: 'block', marginBottom: 4 }}>
                      Custom Affiliate Quote Required
                    </strong>
                    Your Bus reservation will be sent to our approved VIP affiliates. You will not be charged until an
                    affiliate sends a price quote and you choose to accept it in <strong>My Rides</strong>.
                  </div>
                ) : (
                  <>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--kw-text-muted)' }}>
                      Chauffeur Gratuity (min. {minTipPercent}%)
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>${selectedTipAmount.toFixed(2)}</span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                    {[minTipPercent, minTipPercent + 5, minTipPercent + 10].map((pct) => {
                      const isSel = !isCustomTip && selectedTipPercent === pct;
                      const amt = (tierFare * pct) / 100;
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setIsCustomTip(false);
                            setSelectedTipPercent(pct);
                          }}
                          style={{
                            padding: '8px 4px',
                            borderRadius: 12,
                            cursor: 'pointer',
                            background: isSel ? 'var(--kw-gold-soft)' : 'var(--kw-surface-elevated)',
                            border: isSel ? '1.5px solid var(--kw-gold)' : '1px solid var(--kw-border)',
                            color: isSel ? 'var(--kw-gold)' : '#fff',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                          }}
                        >
                          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{pct}%</span>
                          <span style={{ fontSize: 10.5, color: 'var(--kw-text-muted)' }}>${amt.toFixed(2)}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setIsCustomTip(true);
                        if (!customTipText) setCustomTipText(minTipAmount.toFixed(2));
                      }}
                      style={{
                        padding: '8px 4px',
                        borderRadius: 12,
                        cursor: 'pointer',
                        background: isCustomTip ? 'var(--kw-gold-soft)' : 'var(--kw-surface-elevated)',
                        border: isCustomTip ? '1.5px solid var(--kw-gold)' : '1px solid var(--kw-border)',
                        color: isCustomTip ? 'var(--kw-gold)' : '#fff',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                      }}
                    >
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>Custom</span>
                      <span style={{ fontSize: 10.5, color: 'var(--kw-text-muted)' }}>
                        ≥ ${minTipAmount.toFixed(2)}
                      </span>
                    </button>
                  </div>

                  {isCustomTip && (
                    <div className="kw-field-group" style={{ marginTop: 10 }}>
                      <label className="kw-field-label">Custom gratuity amount</label>
                      <div className={`kw-underline-wrap ${!isTipValid ? 'kw-underline-error' : ''}`}>
                        <input
                          className="kw-underline-input"
                          type="number"
                          step="0.01"
                          min={minTipAmount}
                          value={customTipText}
                          onChange={(e) => setCustomTipText(e.target.value)}
                        />
                      </div>
                      {!isTipValid && (
                        <span style={{ fontSize: 11.5, color: 'var(--kw-error)' }}>
                          Minimum chauffeur gratuity is {minTipPercent}% (${minTipAmount.toFixed(2)})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--kw-text-muted)' }}>
                    Total (incl. gratuity)
                  </span>
                  <span style={{ fontSize: 16.5, fontWeight: 600, color: 'var(--kw-gold)' }}>
                    ${totalWithTip.toFixed(2)}
                  </span>
                </div>

                <div style={{ height: 1, background: 'var(--kw-border-subtle)' }} />

                <StripeCardHoldPanel
                  ref={cardHoldRef}
                  onCardChange={(complete, err) => {
                    setCardComplete(complete);
                    setCardError(err);
                  }}
                />
                  </>
                )}
              </div>

              <div className="kw-cta-panel">
                <button
                  type="button"
                  className="kw-primary-btn"
                  disabled={submitting || (!isBusBooking && !isTipValid)}
                  onClick={handleBookNow}
                >
                  {submitting
                    ? 'Reserving...'
                    : !user
                    ? 'Sign in to book'
                    : isBusBooking
                    ? 'Request Bus Quote'
                    : 'Book now'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 4: RESERVATION CONFIRMED ── */}
        {step === 'success' && (
          <div className="kw-card" style={{ textAlign: 'center', padding: 36, maxWidth: 520, margin: '0 auto' }}>
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: '50%',
                background: 'rgba(34, 197, 94, 0.16)',
                color: '#4ade80',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 14,
              }}
            >
              <Check size={28} />
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 600 }}>
              {isBusBooking ? 'Reservation Request Received' : 'Ride Reserved'}
            </h2>
            <p style={{ margin: '0 0 22px', fontSize: 13.5, color: 'var(--kw-text-muted)' }}>
              {isBusBooking
                ? `Request #${confirmedRideId?.slice(0, 8).toUpperCase()} has been sent to our VIP affiliates. Your booking is not locked in until you accept a quote in My Rides (auto-cancels after 3 declines or 5 days of inactivity).`
                : `Confirmation #${confirmedRideId?.slice(0, 8).toUpperCase()} has been sent to your email${profile?.sms_notifications_enabled !== false && profile?.phone ? ' and SMS' : ''}.`}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button type="button" className="kw-primary-btn" onClick={() => navigate('/rides')}>
                View my rides
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmedRideId(null);
                  setSelectedCar(null);
                  setPickupNotes('');
                  setReferenceCode('');
                  setPromoCode('');
                  setGuestName('');
                  setGuestPhone('');
                  setIsCustomTip(false);
                  setCustomTipText('');
                  setCardComplete(false);
                  setCardError(undefined);
                  setStep('book');
                }}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--kw-border)',
                  borderRadius: 25,
                  height: 46,
                  color: '#fff',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Book another ride
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Modals / Bottom Sheets */}
      {showRideTypeSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowRideTypeSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>Select ride service</h3>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--kw-text-muted)' }}>
              Kenick luxury chauffeur options for every ride
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {RIDE_SERVICES.map((svc) => {
                const isSel = rideType === svc.type;
                return (
                  <button
                    key={svc.type}
                    type="button"
                    onClick={() => {
                      setRideType(svc.type);
                      setShowRideTypeSheet(false);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: 14,
                      cursor: 'pointer',
                      background: isSel ? 'var(--kw-gold-soft)' : 'var(--kw-surface-elevated)',
                      border: isSel ? '1.5px solid var(--kw-gold)' : '1px solid var(--kw-border-subtle)',
                      color: '#fff',
                    }}
                  >
                    <div style={{ fontSize: 14.5, fontWeight: 600, color: isSel ? 'var(--kw-gold)' : '#fff' }}>
                      {svc.type}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--kw-text-muted)', marginTop: 2 }}>
                      {svc.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showEventSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowEventSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 600 }}>Select event type</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {EVENT_TYPES.map((ev) => (
                <button
                  key={ev}
                  type="button"
                  onClick={() => {
                    setSelectedEventType(ev);
                    setShowEventSheet(false);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '12px 14px',
                    borderRadius: 12,
                    cursor: 'pointer',
                    background:
                      selectedEventType === ev ? 'var(--kw-gold-soft)' : 'var(--kw-surface-elevated)',
                    border:
                      selectedEventType === ev
                        ? '1.5px solid var(--kw-gold)'
                        : '1px solid var(--kw-border-subtle)',
                    color: '#fff',
                    fontSize: 14.5,
                    fontWeight: 500,
                  }}
                >
                  {ev}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showVipProtocolSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowVipProtocolSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 600 }}>
              Kenick Airport VIP Protocol
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--kw-text-muted)', lineHeight: 1.55 }}>
              Our chauffeurs monitor live flight arrivals, adjust pickup times automatically for delays,
              and include complimentary airport wait time after landing so your transition is effortless.
            </p>
            <button type="button" className="kw-primary-btn" onClick={() => setShowVipProtocolSheet(false)}>
              Got it
            </button>
          </div>
        </div>
      )}

      {showNotesSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowNotesSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 600 }}>Pickup notes</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="kw-field-group">
                <label className="kw-field-label">Instructions for your chauffeur</label>
                <div className="kw-underline-wrap">
                  <input
                    className="kw-underline-input"
                    type="text"
                    placeholder="Gate code, luggage details, etc."
                    value={pickupNotes}
                    onChange={(e) => setPickupNotes(e.target.value)}
                  />
                </div>
              </div>
              <div className="kw-field-group">
                <label className="kw-field-label">Reference code (optional)</label>
                <div className="kw-underline-wrap">
                  <input
                    className="kw-underline-input"
                    type="text"
                    placeholder="Expense or booking ref"
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                  />
                </div>
              </div>
              <button type="button" className="kw-primary-btn" onClick={() => setShowNotesSheet(false)}>
                Save notes
              </button>
            </div>
          </div>
        </div>
      )}

      {showOfferSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowOfferSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 600 }}>Apply offer</h3>
            <div className="kw-field-group" style={{ marginBottom: 18 }}>
              <label className="kw-field-label">Promo code</label>
              <div className="kw-underline-wrap">
                <input
                  className="kw-underline-input"
                  type="text"
                  placeholder="Enter offer code"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                />
              </div>
            </div>
            <button type="button" className="kw-primary-btn" onClick={() => setShowOfferSheet(false)}>
              Apply
            </button>
          </div>
        </div>
      )}

      {showGuestSheet && (
        <div className="kw-sheet-backdrop" onClick={() => setShowGuestSheet(false)}>
          <div className="kw-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="kw-sheet-handle" />
            <h3 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 600 }}>
              Book for another passenger
            </h3>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--kw-text-muted)' }}>
              Leave blank to book for yourself.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="kw-field-group">
                <label className="kw-field-label">Guest full name</label>
                <div className="kw-underline-wrap">
                  <input
                    className="kw-underline-input"
                    type="text"
                    placeholder="Passenger name"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                  />
                </div>
              </div>
              <div className="kw-field-group">
                <label className="kw-field-label">Guest phone number</label>
                <div className="kw-underline-wrap">
                  <input
                    className="kw-underline-input"
                    type="tel"
                    placeholder="+1 555 010 9988"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                  />
                </div>
              </div>
              <button type="button" className="kw-primary-btn" onClick={() => setShowGuestSheet(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const menuItemStyle: React.CSSProperties = {
  width: '100%',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '9px 10px',
  borderRadius: 10,
  background: 'transparent',
  border: 'none',
  color: '#fff',
  fontSize: 13.5,
  fontWeight: 500,
  cursor: 'pointer',
  textAlign: 'left',
};
