import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Navigation, X } from 'lucide-react';
import {
  getCurrentUserLocation,
  reverseGeocode,
  type LocationSuggestion,
} from '../services/locationService';

interface Props {
  activeField: 'pickup' | 'dropoff';
  pickupLocation: LocationSuggestion | null;
  dropoffLocation: LocationSuggestion | null;
  onSelectFromMap: (field: 'pickup' | 'dropoff', loc: LocationSuggestion) => void;
  onSwitchField: (field: 'pickup' | 'dropoff') => void;
  onClose: () => void;
}

export default function InteractiveMapPicker({
  activeField,
  pickupLocation,
  dropoffLocation,
  onSelectFromMap,
  onSwitchField,
  onClose,
}: Props) {
  const mapRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropoffMarkerRef = useRef<any>(null);
  const routeLineRef = useRef<any>(null);
  const activeFieldRef = useRef(activeField);

  const [isResolving, setIsResolving] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    activeFieldRef.current = activeField;
  }, [activeField]);

  useEffect(() => {
    let cancelled = false;

    const initMap = () => {
      if (cancelled || !mapRef.current || leafletMapRef.current) return;
      const L = (window as any).L;
      if (!L) return;

      const centerLat =
        (activeField === 'pickup' ? pickupLocation?.lat : dropoffLocation?.lat) ||
        pickupLocation?.lat ||
        39.7684;
      const centerLng =
        (activeField === 'pickup' ? pickupLocation?.lng : dropoffLocation?.lng) ||
        pickupLocation?.lng ||
        -86.1581;

      const map = L.map(mapRef.current, { zoomControl: false }).setView([centerLat, centerLng], 12);
      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; CartoDB',
        subdomains: 'abcd',
        maxZoom: 20,
      }).addTo(map);
      L.control.zoom({ position: 'bottomright' }).addTo(map);

      map.on('click', async (e: any) => {
        const { lat, lng } = e.latlng;
        setIsResolving(true);
        try {
          const resolved = await reverseGeocode(lat, lng);
          if (resolved) {
            onSelectFromMap(activeFieldRef.current, resolved);
          }
        } finally {
          setIsResolving(false);
        }
      });

      leafletMapRef.current = map;
      setMapReady(true);
    };

    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    if ((window as any).L) {
      initMap();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src*="unpkg.com/leaflet@1.9.4/dist/leaflet.js"]'
      );
      if (existing) {
        existing.addEventListener('load', initMap);
      } else {
        const script = document.createElement('script');
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.async = true;
        script.onload = initMap;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  // Sync markers & route line whenever pickup/dropoff coordinates change
  useEffect(() => {
    const map = leafletMapRef.current;
    const L = (window as any).L;
    if (!map || !L || !mapReady) return;

    const makePin = (color: string) =>
      L.divIcon({
        className: '',
        html: `<div style="width:16px;height:16px;border-radius:50%;background:${color};border:3px solid #0b0d12;box-shadow:0 0 0 2px ${color}55;"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });

    if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }
    if (dropoffMarkerRef.current) {
      dropoffMarkerRef.current.remove();
      dropoffMarkerRef.current = null;
    }
    if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }

    if (pickupLocation && (pickupLocation.lat !== 0 || pickupLocation.lng !== 0)) {
      pickupMarkerRef.current = L.marker([pickupLocation.lat, pickupLocation.lng], {
        icon: makePin('#EAB308'),
      }).addTo(map);
    }
    if (dropoffLocation && (dropoffLocation.lat !== 0 || dropoffLocation.lng !== 0)) {
      dropoffMarkerRef.current = L.marker([dropoffLocation.lat, dropoffLocation.lng], {
        icon: makePin('#ffffff'),
      }).addTo(map);
    }

    if (
      pickupLocation &&
      dropoffLocation &&
      (pickupLocation.lat !== 0 || pickupLocation.lng !== 0) &&
      (dropoffLocation.lat !== 0 || dropoffLocation.lng !== 0)
    ) {
      routeLineRef.current = L.polyline(
        [
          [pickupLocation.lat, pickupLocation.lng],
          [dropoffLocation.lat, dropoffLocation.lng],
        ],
        { color: '#EAB308', weight: 3, opacity: 0.85, dashArray: '6, 6' }
      ).addTo(map);
      map.fitBounds(routeLineRef.current.getBounds(), { padding: [44, 44] });
    } else if (activeField === 'pickup' && pickupLocation && (pickupLocation.lat !== 0 || pickupLocation.lng !== 0)) {
      map.setView([pickupLocation.lat, pickupLocation.lng], 13);
    } else if (activeField === 'dropoff' && dropoffLocation && (dropoffLocation.lat !== 0 || dropoffLocation.lng !== 0)) {
      map.setView([dropoffLocation.lat, dropoffLocation.lng], 13);
    }
  }, [pickupLocation, dropoffLocation, activeField, mapReady]);

  const handleCenterOnGps = async () => {
    setIsResolving(true);
    try {
      const loc = await getCurrentUserLocation();
      if (leafletMapRef.current) {
        leafletMapRef.current.setView([loc.lat, loc.lng], 14);
      }
      onSelectFromMap(activeField, loc);
    } catch {
      // ignore
    } finally {
      setIsResolving(false);
    }
  };

  return (
    <aside className="kw-card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* Map Header */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--kw-border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => onSwitchField('pickup')}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              border: activeField === 'pickup' ? '1px solid var(--kw-gold)' : '1px solid var(--kw-border)',
              background: activeField === 'pickup' ? 'var(--kw-gold-soft)' : 'transparent',
              color: activeField === 'pickup' ? 'var(--kw-gold)' : 'var(--kw-text-muted)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Pick Pickup
          </button>
          <button
            type="button"
            onClick={() => onSwitchField('dropoff')}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              border: activeField === 'dropoff' ? '1px solid var(--kw-gold)' : '1px solid var(--kw-border)',
              background: activeField === 'dropoff' ? 'var(--kw-gold-soft)' : 'transparent',
              color: activeField === 'dropoff' ? 'var(--kw-gold)' : 'var(--kw-text-muted)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Pick Destination
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={handleCenterOnGps}
            title="Use my current location"
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              border: '1px solid var(--kw-border)',
              background: 'var(--kw-surface-elevated)',
              color: 'var(--kw-gold)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <Navigation size={14} />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Back to ride overview"
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              border: '1px solid var(--kw-border)',
              background: 'var(--kw-surface-elevated)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Map Canvas */}
      <div style={{ position: 'relative', width: '100%', height: 370, background: '#0d0e11' }}>
        <div ref={mapRef} style={{ width: '100%', height: '100%' }} />
        <div
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            zIndex: 450,
            background: 'rgba(11, 13, 18, 0.88)',
            border: '1px solid var(--kw-border)',
            borderRadius: 12,
            padding: '7px 12px',
            fontSize: 12,
            color: '#fff',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'none',
          }}
        >
          {isResolving ? (
            <>
              <Loader2 size={14} style={{ color: 'var(--kw-gold)', animation: 'spin 1s linear infinite' }} />
              <span>Resolving address...</span>
            </>
          ) : (
            <>
              <MapPin size={14} style={{ color: 'var(--kw-gold)' }} />
              <span>
                Click map to set {activeField === 'pickup' ? 'pickup location' : 'destination'}
              </span>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
