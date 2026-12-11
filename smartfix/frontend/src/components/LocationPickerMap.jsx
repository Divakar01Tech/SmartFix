import { useState, useEffect, useCallback, useRef } from 'react';
import { GoogleMap, useJsApiLoader, Marker as GoogleMarker, Circle as GoogleCircle } from '@react-google-maps/api';
import { MapContainer, TileLayer, Marker as LeafletMarker, Circle as LeafletCircle, Popup as LeafletPopup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { getUserCurrentLocation, reverseGeocodeCoords, DEFAULT_COORDS } from '../utils/geolocation';
import { MapPin, CheckCircle2, Navigation, Info, AlertCircle } from 'lucide-react';
import './LocationPickerMap.css';

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
const hasGoogleKey = GOOGLE_MAPS_API_KEY && !GOOGLE_MAPS_API_KEY.includes('REPLACE');

const MAP_STYLES = [
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
];

// Leaflet custom marker icon
const pinIcon = L.divIcon({
  className: 'location-picker-pin',
  html: `<div class="picker-marker"><span class="marker-pulse"></span><div class="marker-icon-wrapper">📍</div></div>`,
  iconSize: [40, 40],
  iconAnchor: [20, 40],
});

// Live user blue dot icon
const liveDotIcon = L.divIcon({
  className: 'location-live-dot',
  html: `<div class="live-blue-dot"><span class="live-blue-ring"></span></div>`,
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

function LeafletChangeCenter({ center, zoom = 15 }) {
  const map = useMap();
  const prevRef = useRef(null);
  useEffect(() => {
    if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return;
    const prev = prevRef.current;
    if (!prev || Math.abs(prev.lat - center.lat) > 0.0001 || Math.abs(prev.lng - center.lng) > 0.0001) {
      prevRef.current = { lat: center.lat, lng: center.lng };
      map.setView([center.lat, center.lng], zoom, { animate: true });
    }
  }, [center, zoom, map]);
  return null;
}

function LeafletLocationClicker({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

const LocationPickerMap = ({
  onAddressSelect,
  onLocationSelect,
  initialAddress,
  externalLat,
  externalLng,
  autoLocate = true,
}) => {
  const hasExternalCoords =
    Number.isFinite(Number(externalLat)) &&
    Number.isFinite(Number(externalLng)) &&
    Number(externalLat) !== 0 &&
    Number(externalLng) !== 0;

  const [position, setPosition] = useState(() =>
    hasExternalCoords
      ? { lat: Number(externalLat), lng: Number(externalLng) }
      : DEFAULT_COORDS
  );
  const [liveUserPos, setLiveUserPos] = useState(null);
  const [accuracyMeters, setAccuracyMeters] = useState(null);
  const [selectedText, setSelectedText] = useState(initialAddress || '');
  const [locating, setLocating] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [locationSource, setLocationSource] = useState('default'); // 'gps' | 'ip' | 'manual' | 'default'
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [mapType, setMapType] = useState('hybrid');

  const onAddressSelectRef = useRef(onAddressSelect);
  const onLocationSelectRef = useRef(onLocationSelect);
  onAddressSelectRef.current = onAddressSelect;
  onLocationSelectRef.current = onLocationSelect;

  const userManuallyPickedRef = useRef(false);

  const { isLoaded } = useJsApiLoader({
    googleMapsApiKey: hasGoogleKey ? GOOGLE_MAPS_API_KEY : '',
    id: 'google-map-script',
  });

  // Sync external coordinates if parent updates them
  useEffect(() => {
    if (
      Number.isFinite(Number(externalLat)) &&
      Number.isFinite(Number(externalLng)) &&
      Number(externalLat) !== 0 &&
      Number(externalLng) !== 0
    ) {
      const nLat = Number(externalLat);
      const nLng = Number(externalLng);
      setPosition((prev) => {
        if (Math.abs(prev.lat - nLat) < 0.00005 && Math.abs(prev.lng - nLng) < 0.00005) {
          return prev;
        }
        return { lat: nLat, lng: nLng };
      });
    }
  }, [externalLat, externalLng]);

  useEffect(() => {
    if (initialAddress && !selectedText) {
      setSelectedText(initialAddress);
    }
  }, [initialAddress, selectedText]);

  const emitSelection = useCallback((addr, coords, meta = {}) => {
    setSelectedText(addr);
    if (onAddressSelectRef.current && addr) onAddressSelectRef.current(addr);
    if (onLocationSelectRef.current && coords) {
      onLocationSelectRef.current({
        lat: coords.lat,
        lng: coords.lng,
        address: addr,
        source: meta.source || 'manual',
        accuracy: meta.accuracy || null,
      });
    }
  }, []);

  const handleManualPick = useCallback(async (lat, lng) => {
    userManuallyPickedRef.current = true;
    const coords = { lat, lng };
    setPosition(coords);
    setGpsActive(true);
    setLocationSource('manual');
    setErrorMsg('');
    setInfoMsg('');
    const tempLabel = `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    emitSelection(tempLabel, coords, { source: 'manual' });

    const resolved = await reverseGeocodeCoords(lat, lng);
    if (resolved) {
      emitSelection(resolved, coords, { source: 'manual' });
    }
  }, [emitSelection]);

  const handleMapClick = useCallback((e) => {
    const lat = e.latLng.lat();
    const lng = e.latLng.lng();
    handleManualPick(lat, lng);
  }, [handleManualPick]);

  const handleFetchLiveLocation = useCallback(async (isAutoMount = false) => {
    setLocating(true);
    setErrorMsg('');
    if (!isAutoMount) {
      setInfoMsg('');
    }
    try {
      const coords = await getUserCurrentLocation({
        enableHighAccuracy: true,
        timeout: 12000,
        allowIpFallback: true,
      });
      const lat = coords.lat;
      const lng = coords.lng;

      // If user already tapped the map manually while auto-locate was running, don't override their pin
      if (isAutoMount && userManuallyPickedRef.current) {
        setLocating(false);
        return;
      }

      setPosition({ lat, lng });
      setLiveUserPos({ lat, lng });
      setAccuracyMeters(coords.accuracy || null);
      setGpsActive(true);
      setLocationSource(coords.source || 'gps');
      setLocating(false);
      setErrorMsg('');

      if (coords.source === 'ip') {
        const cityLabel = [coords.city, coords.region].filter(Boolean).join(', ') || 'Tamil Nadu';
        setInfoMsg(
          coords.permissionDenied
            ? `Browser GPS permission is blocked. Showing approximate location (${cityLabel}) — please allow Location access or tap/drag the pin on the map.`
            : `Approximate network location detected (${cityLabel}). Drag the pin or tap "Use My Live GPS" outdoors for exact doorstep precision.`
        );
      } else {
        setInfoMsg('');
      }

      const initialLabel =
        coords.source === 'ip'
          ? `Approximate Location (${[coords.city, coords.region].filter(Boolean).join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`})`
          : `Live GPS Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

      emitSelection(initialLabel, { lat, lng }, { source: coords.source, accuracy: coords.accuracy });

      // Resolve human-readable street/area address asynchronously
      const resolvedAddress = await reverseGeocodeCoords(lat, lng);
      if (resolvedAddress && (!isAutoMount || !userManuallyPickedRef.current)) {
        emitSelection(resolvedAddress, { lat, lng }, { source: coords.source, accuracy: coords.accuracy });
      }
    } catch (err) {
      console.warn('GPS location error:', err.message);
      setLocating(false);
      setErrorMsg(
        err.message ||
          'Could not fetch live GPS position. Please enable Location services or tap on the map to pin your location.'
      );
    }
  }, [emitSelection]);

  // Automatically fetch user's live location on mount across all devices
  useEffect(() => {
    if (autoLocate) {
      handleFetchLiveLocation(true);
    }
  }, [autoLocate, handleFetchLiveLocation]);

  const containerStyle = { width: '100%', height: '280px', borderRadius: '12px' };

  const renderLeafletTileLayer = () => {
    switch (mapType) {
      case 'roadmap':
        return (
          <TileLayer
            key="google-roadmap"
            attribution="&copy; Google Maps"
            url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
          />
        );
      case 'satellite':
        return (
          <TileLayer
            key="google-satellite"
            attribution="&copy; Google Maps"
            url="https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"
          />
        );
      case 'terrain':
        return (
          <TileLayer
            key="google-terrain"
            attribution="&copy; Google Maps"
            url="https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}"
          />
        );
      case 'hybrid':
      default:
        return (
          <TileLayer
            key="google-hybrid"
            attribution="&copy; Google Maps"
            url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
          />
        );
    }
  };

  return (
    <div className="location-picker-wrapper">
      <div className="picker-header">
        <div className="picker-title">
          <MapPin size={18} className="text-blue-600" />
          <span>Pinpoint Service Location on Map</span>
        </div>
        <button
          type="button"
          className={`fetch-gps-btn ${gpsActive && locationSource === 'gps' ? 'active' : ''}`}
          onClick={() => handleFetchLiveLocation(false)}
          disabled={locating}
        >
          <Navigation size={14} className={locating ? 'spin-icon' : ''} />
          {locating
            ? 'Detecting Live GPS...'
            : gpsActive && locationSource === 'gps'
            ? 'Live GPS Active 📍'
            : 'Use My Live GPS Location'}
        </button>
      </div>

      {/* Responsive Map Type & Quick Locate Toolbar (no overlap with mobile zoom buttons) */}
      <div className="picker-toolbar">
        <div className="floating-layer-switcher">
          <button
            type="button"
            className={`layer-tab ${mapType === 'hybrid' ? 'active' : ''}`}
            onClick={() => setMapType('hybrid')}
          >
            🌍 Hybrid
          </button>
          <button
            type="button"
            className={`layer-tab ${mapType === 'roadmap' ? 'active' : ''}`}
            onClick={() => setMapType('roadmap')}
          >
            🗺️ Street
          </button>
          <button
            type="button"
            className={`layer-tab ${mapType === 'terrain' ? 'active' : ''}`}
            onClick={() => setMapType('terrain')}
          >
            🏔️ Terrain
          </button>
        </div>

        <button
          type="button"
          className={`toolbar-gps-pill ${gpsActive ? 'active' : ''}`}
          onClick={() => handleFetchLiveLocation(false)}
          disabled={locating}
          title="Center on My Live Location"
        >
          <Navigation size={13} className={locating ? 'spin-icon' : ''} />
          <span>{locating ? 'Locating...' : 'My Location'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="picker-alert picker-alert-error">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{errorMsg}</span>
        </div>
      )}

      {!errorMsg && infoMsg && (
        <div className="picker-alert picker-alert-info">
          <Info size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{infoMsg}</span>
        </div>
      )}

      <div className="picker-map-frame" style={{ position: 'relative' }}>
        {hasGoogleKey && isLoaded ? (
          <GoogleMap
            mapContainerStyle={containerStyle}
            center={position}
            zoom={locationSource === 'ip' ? 13 : 16}
            mapTypeId={mapType}
            onClick={handleMapClick}
            options={{
              styles: mapType === 'roadmap' ? MAP_STYLES : [],
              disableDefaultUI: false,
              zoomControl: true,
              streetViewControl: false,
              fullscreenControl: false,
              mapTypeControl: false,
            }}
          >
            {liveUserPos && accuracyMeters && accuracyMeters <= 2000 && (
              <GoogleCircle
                center={liveUserPos}
                radius={Math.max(accuracyMeters, 30)}
                options={{
                  fillColor: '#3b82f6',
                  fillOpacity: 0.14,
                  strokeColor: '#2563eb',
                  strokeOpacity: 0.45,
                  strokeWeight: 1,
                }}
              />
            )}
            <GoogleMarker
              position={position}
              draggable={true}
              onDragEnd={(e) => {
                const lat = e.latLng.lat();
                const lng = e.latLng.lng();
                handleManualPick(lat, lng);
              }}
            />
          </GoogleMap>
        ) : (
          /* Leaflet OpenStreetMap fallback when Google key is not set */
          <MapContainer
            center={[position.lat, position.lng]}
            zoom={locationSource === 'ip' ? 13 : 15}
            scrollWheelZoom={false}
            className="picker-map"
            style={{ height: '280px', width: '100%', borderRadius: '12px' }}
          >
            <LeafletChangeCenter center={position} zoom={locationSource === 'ip' ? 13 : 16} />
            {renderLeafletTileLayer()}
            <LeafletLocationClicker onPick={handleManualPick} />
            {liveUserPos && (
              <>
                {accuracyMeters && accuracyMeters <= 2000 && (
                  <LeafletCircle
                    center={[liveUserPos.lat, liveUserPos.lng]}
                    radius={Math.max(accuracyMeters, 30)}
                    pathOptions={{
                      color: '#2563eb',
                      fillColor: '#3b82f6',
                      fillOpacity: 0.15,
                      weight: 1,
                    }}
                  />
                )}
                <LeafletMarker position={[liveUserPos.lat, liveUserPos.lng]} icon={liveDotIcon} />
              </>
            )}
            <LeafletMarker
              position={[position.lat, position.lng]}
              icon={pinIcon}
              draggable={true}
              eventHandlers={{
                dragend: (e) => {
                  const marker = e.target;
                  const latlng = marker.getLatLng();
                  handleManualPick(latlng.lat, latlng.lng);
                },
              }}
            >
              <LeafletPopup>
                <strong>Selected Service Spot</strong>
                <br />
                {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
              </LeafletPopup>
            </LeafletMarker>
          </MapContainer>
        )}
      </div>

      <div className="selected-location-bar">
        <CheckCircle2 size={16} color={gpsActive ? '#059669' : '#d97706'} style={{ flexShrink: 0 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
          <span style={{ wordBreak: 'break-word' }}>
            Selected Spot: <strong>{selectedText || 'Detecting your live location...'}</strong>
          </span>
          <small style={{ fontSize: '0.75rem', color: '#047857' }}>
            {locationSource === 'gps'
              ? '🛰️ Live Device GPS'
              : locationSource === 'ip'
              ? '🌐 Network Approximate Location'
              : locationSource === 'manual'
              ? '📌 Pinned on Map'
              : '⏳ Locating...'}
            {' • '}
            {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
          </small>
        </div>
      </div>

      <p style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '6px', marginBottom: 0 }}>
        📌 Tap anywhere on the map or drag the 📍 pin to fine-tune your exact doorstep spot.
      </p>
    </div>
  );
};

export default LocationPickerMap;
