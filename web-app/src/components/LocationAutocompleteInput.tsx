import { useEffect, useRef, useState } from 'react';
import { Loader2, Map as MapIcon, MapPin, Navigation, Search, X } from 'lucide-react';
import {
  getCurrentUserLocation,
  getInstantPrefixSuggestions,
  resolveLocationCoordinates,
  searchPlaces,
  type LocationSuggestion,
} from '../services/locationService';

interface Props {
  label: string;
  placeholder: string;
  value: string;
  isPickup?: boolean;
  isMapActive?: boolean;
  onOpenMap?: () => void;
  onChangeText: (text: string) => void;
  onSelectLocation: (loc: LocationSuggestion) => void;
  onClear: () => void;
}

export default function LocationAutocompleteInput({
  label,
  placeholder,
  value,
  isPickup = false,
  isMapActive = false,
  onOpenMap,
  onChangeText,
  onSelectLocation,
  onClear,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [results, setResults] = useState<LocationSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleInputChange = (nextValue: string) => {
    onChangeText(nextValue);
    setHighlightedIdx(-1);

    if (timerRef.current) window.clearTimeout(timerRef.current);

    const trimmed = nextValue.trim();
    if (!trimmed) {
      reqSeqRef.current++;
      setResults([]);
      setIsSearching(false);
      setIsOpen(isPickup);
      return;
    }

    // Show instant prefix-cached matches immediately while network request runs
    const instant = getInstantPrefixSuggestions(trimmed);
    if (instant.length > 0) {
      setResults(instant);
    }

    setIsOpen(true);
    setIsSearching(true);
    const currentReq = ++reqSeqRef.current;

    timerRef.current = window.setTimeout(async () => {
      try {
        const fetched = await searchPlaces(trimmed);
        if (currentReq !== reqSeqRef.current) return;
        setResults(fetched);
      } catch {
        if (currentReq !== reqSeqRef.current) return;
      } finally {
        if (currentReq === reqSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, 80);
  };

  const handlePick = async (item: LocationSuggestion) => {
    const pickSeq = ++reqSeqRef.current;
    setIsOpen(false);
    setHighlightedIdx(-1);
    setIsSearching(true);
    try {
      const resolved = await resolveLocationCoordinates(item);
      if (pickSeq !== reqSeqRef.current) return;
      if (resolved) {
        onChangeText(resolved.placeName || item.placeName);
        onSelectLocation(resolved);
      }
    } finally {
      if (pickSeq === reqSeqRef.current) {
        setIsSearching(false);
      }
    }
  };

  const handleUseCurrentLocation = async () => {
    setIsLocating(true);
    try {
      const loc = await getCurrentUserLocation();
      setIsOpen(false);
      onChangeText(loc.placeName);
      onSelectLocation(loc);
    } catch (err: any) {
      setIsOpen(false);
      alert(err?.message || 'Unable to access your current location.');
    } finally {
      setIsLocating(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || results.length === 0) {
      if (e.key === 'Escape') setIsOpen(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && highlightedIdx >= 0 && results[highlightedIdx]) {
      e.preventDefault();
      handlePick(results[highlightedIdx]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="kw-field-group" style={{ position: 'relative' }}>
      <label className="kw-field-label">{label}</label>
      <div className="kw-underline-wrap">
        {isPickup ? (
          <Search size={16} style={{ color: 'var(--kw-gold)', marginRight: 8, flexShrink: 0 }} />
        ) : (
          <MapPin size={16} style={{ color: 'var(--kw-text-muted)', marginRight: 8, flexShrink: 0 }} />
        )}
        <input
          className="kw-underline-input"
          type="text"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onFocus={() => {
            if (value.trim() || isPickup) setIsOpen(true);
          }}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {isSearching && (
          <Loader2
            size={15}
            style={{
              color: 'var(--kw-gold)',
              marginRight: 6,
              flexShrink: 0,
              animation: 'spin 1s linear infinite',
            }}
          />
        )}
        {value && (
          <button
            type="button"
            className="kw-clear-btn"
            onClick={() => {
              reqSeqRef.current++;
              setResults([]);
              setIsSearching(false);
              onClear();
            }}
            aria-label={`Clear ${label}`}
          >
            <X size={16} />
          </button>
        )}
        {onOpenMap && (
          <button
            type="button"
            onClick={() => {
              setIsOpen(false);
              onOpenMap();
            }}
            title={`Pick ${label.toLowerCase()} on map`}
            aria-label={`Pick ${label.toLowerCase()} on map`}
            style={{
              marginLeft: 4,
              width: 30,
              height: 30,
              borderRadius: 8,
              border: isMapActive ? '1px solid var(--kw-gold)' : '1px solid var(--kw-border-subtle)',
              background: isMapActive ? 'var(--kw-gold-soft)' : 'var(--kw-surface-elevated)',
              color: isMapActive ? 'var(--kw-gold)' : 'var(--kw-text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <MapIcon size={15} />
          </button>
        )}
      </div>

      {isOpen && (results.length > 0 || (isPickup && !value.trim())) && (
        <div
          className="kw-card"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: '100%',
            marginTop: 6,
            padding: 6,
            zIndex: 55,
            maxHeight: 260,
            overflowY: 'auto',
            boxShadow: '0 16px 40px rgba(0,0,0,0.72)',
          }}
        >
          {isPickup && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleUseCurrentLocation();
              }}
              style={{
                width: '100%',
                textAlign: 'left',
                background: 'rgba(234, 179, 8, 0.08)',
                border: 'none',
                borderRadius: 12,
                padding: '10px 12px',
                color: 'var(--kw-gold)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13.5,
                fontWeight: 500,
                marginBottom: results.length > 0 ? 4 : 0,
              }}
            >
              <Navigation size={15} />
              <span>{isLocating ? 'Detecting location...' : 'Use current location'}</span>
            </button>
          )}

          {results.map((r, idx) => {
            const isHighlighted = idx === highlightedIdx;
            return (
              <button
                key={r.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handlePick(r);
                }}
                onMouseEnter={() => setHighlightedIdx(idx)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: isHighlighted ? 'var(--kw-surface-elevated)' : 'transparent',
                  border: 'none',
                  borderRadius: 12,
                  padding: '10px 12px',
                  color: '#fff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <MapPin
                  size={15}
                  style={{ color: 'var(--kw-text-muted)', marginTop: 3, flexShrink: 0 }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 14, fontWeight: 500 }}>{r.mainText}</span>
                  {r.secondaryText && (
                    <span style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>
                      {r.secondaryText}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
