// Default fallback coordinates (Sivagangai / Tamil Nadu center)
export const DEFAULT_COORDS = { lat: 9.8433, lng: 78.4809 };

/**
 * Fetch approximate location via HTTPS IP geolocation providers as a last-resort
 * fallback when hardware GPS / browser geolocation fails or times out indoors.
 */
async function getIpLocationFallback() {
  const providers = [
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch('https://ipwho.is/', { signal: controller.signal });
        if (!res.ok) throw new Error('ipwho.is HTTP error');
        const data = await res.json();
        if (data && data.success !== false && Number.isFinite(Number(data.latitude)) && Number.isFinite(Number(data.longitude))) {
          return {
            lat: Number(data.latitude),
            lng: Number(data.longitude),
            city: data.city || '',
            region: data.region || '',
            accuracy: 5000,
            source: 'ip',
            isApproximate: true,
          };
        }
        throw new Error('Invalid ipwho.is payload');
      } finally {
        clearTimeout(timer);
      }
    },
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch('https://ipapi.co/json/', { signal: controller.signal });
        if (!res.ok) throw new Error('ipapi.co HTTP error');
        const data = await res.json();
        if (data && Number.isFinite(Number(data.latitude)) && Number.isFinite(Number(data.longitude))) {
          return {
            lat: Number(data.latitude),
            lng: Number(data.longitude),
            city: data.city || '',
            region: data.region || '',
            accuracy: 5000,
            source: 'ip',
            isApproximate: true,
          };
        }
        throw new Error('Invalid ipapi.co payload');
      } finally {
        clearTimeout(timer);
      }
    },
  ];

  for (const tryProvider of providers) {
    try {
      return await tryProvider();
    } catch {
      // Try next provider
    }
  }
  return null;
}

/**
 * Brief watchPosition fallback for Android/iOS browsers where getCurrentPosition
 * times out on cold GPS start while watchPosition quickly yields a network/cached fix.
 */
function tryWatchPositionOnce(timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return reject(new Error('Geolocation not supported'));
    }

    let settled = false;
    let watchId = null;

    const cleanup = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Location watch timed out'));
      }
    }, timeoutMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            source: 'gps',
            isApproximate: false,
          });
        }
      },
      (err) => {
        if (!settled && err?.code === 1) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        }
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 180000 }
    );
  });
}

/**
 * Smart Geolocation Utility with Multi-Layer Mobile & Cross-Device Fallback.
 * Works reliably on Android Chrome, iOS Safari, Desktop, and varying network conditions.
 *
 * Pipeline:
 * 1. High-Accuracy Hardware GPS (12s)
 * 2. Low-Accuracy Mobile Network / Wi-Fi Triangulation (12s, accepts 2min cached fix)
 * 3. Brief watchPosition lock (7s) for cold-start mobile GPS
 * 4. Optional HTTPS IP Geolocation fallback (when GPS unavailable/timed out)
 */
export const getUserCurrentLocation = async (options = {}) => {
  const {
    timeout = 12000,
    enableHighAccuracy = true,
    allowIpFallback = true,
  } = options;

  const tryBrowserGps = (highAccuracy, reqTimeout, maxAge = 60000) => {
    return new Promise((resolve, reject) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return reject(Object.assign(new Error('Geolocation is not supported by your browser.'), { code: 0 }));
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            source: 'gps',
            isApproximate: false,
          });
        },
        (err) => reject(err),
        { enableHighAccuracy: highAccuracy, timeout: reqTimeout, maximumAge: maxAge }
      );
    });
  };

  let permissionDenied = false;

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    // 1. High-Accuracy GPS (Hardware GPS on mobile/desktop)
    try {
      return await tryBrowserGps(enableHighAccuracy, timeout, 60000);
    } catch (err1) {
      if (err1?.code === 1) {
        permissionDenied = true;
      } else {
        console.warn('High-accuracy GPS failed, trying mobile network triangulation...', err1?.message);
      }
    }

    // 2. Low-Accuracy Mobile Triangulation (Cell Towers / Wi-Fi)
    if (!permissionDenied) {
      try {
        return await tryBrowserGps(false, Math.max(timeout, 12000), 180000);
      } catch (err2) {
        if (err2?.code === 1) {
          permissionDenied = true;
        } else {
          console.warn('Low-accuracy GPS failed, trying watchPosition lock...', err2?.message);
        }
      }
    }

    // 3. Brief watchPosition fallback for cold-start mobile GPS
    if (!permissionDenied) {
      try {
        return await tryWatchPositionOnce(7000);
      } catch (err3) {
        if (err3?.code === 1) {
          permissionDenied = true;
        } else {
          console.warn('watchPosition fallback failed:', err3?.message);
        }
      }
    }
  }

  // 4. IP-based approximate geolocation fallback (helps center the map near user's city/area)
  if (allowIpFallback) {
    const ipCoords = await getIpLocationFallback();
    if (ipCoords) {
      return {
        ...ipCoords,
        permissionDenied,
      };
    }
  }

  if (permissionDenied) {
    const err = new Error('Location permission is blocked in your browser. Please allow location access in site settings or tap on the map to pin your location.');
    err.code = 1;
    throw err;
  }

  throw new Error('Could not detect your live GPS location. Please ensure device Location/GPS is turned ON or tap on the map to pin your location.');
};

/**
 * Reverse geocode coordinates to a readable local address using OpenStreetMap Nominatim.
 * Falls back cleanly to a coordinate string if offline or rate-limited.
 */
export const reverseGeocodeCoords = async (lat, lng) => {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return '';

  const fallbackLabel = `Live Location (${numLat.toFixed(4)}, ${numLng.toFixed(4)})`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(numLat)}&lon=${encodeURIComponent(numLng)}&zoom=18&addressdetails=1`,
      {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }
    );
    clearTimeout(timer);
    if (!res.ok) return fallbackLabel;

    const data = await res.json();
    const addr = data?.address || {};
    const parts = [
      addr.house_number && addr.road ? `${addr.house_number} ${addr.road}` : addr.road,
      addr.neighbourhood || addr.suburb || addr.hamlet || addr.village,
      addr.town || addr.city || addr.county || addr.state_district,
      addr.state,
    ].filter(Boolean);

    const uniqueParts = [...new Set(parts)];
    if (uniqueParts.length > 0) {
      return uniqueParts.join(', ');
    }
    if (data?.display_name) {
      return data.display_name.split(',').slice(0, 4).join(',').trim();
    }
    return fallbackLabel;
  } catch {
    return fallbackLabel;
  }
};

/**
 * Watch user location with automatic fallback for mobile background/HTTP restrictions
 */
export const watchUserLocation = (onSuccess, onError, options = {}) => {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    if (onError) onError(new Error('Geolocation not supported'));
    return () => {};
  }

  let watchId = null;
  let stopped = false;

  const startWatch = (highAccuracy) => {
    if (stopped) return;
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        onSuccess({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          heading: pos.coords.heading || 0,
          speed: pos.coords.speed || 0,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        console.warn(`watchPosition (highAccuracy=${highAccuracy}) error:`, err.message);
        if (err?.code === 1) {
          if (onError) {
            onError(new Error('Location permission denied. Please enable Location permission in your browser settings.'));
          }
          return;
        }
        if (highAccuracy) {
          if (watchId !== null) navigator.geolocation.clearWatch(watchId);
          startWatch(false);
        } else if (onError) {
          onError(new Error('Could not access live GPS location. Please ensure device Location is turned ON.'));
        }
      },
      { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 30000, ...options }
    );
  };

  startWatch(options.enableHighAccuracy !== false);

  return () => {
    stopped = true;
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
    }
  };
};
