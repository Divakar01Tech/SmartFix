import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { mockWorkers } from '../data/mockData';
import { HOME_SERVICES } from '../data/servicesData';
import { useAuth } from '../context/AuthContext';
import { useCall } from '../context/CallContext';
import { apiService } from '../services/api';
import socket from '../services/socket';
import LocationPickerMap from '../components/LocationPickerMap';
import PaymentModal from '../components/PaymentModal';
import LiveTrackerMap from '../components/LiveTrackerMap';
import { getUserCurrentLocation } from '../utils/geolocation';
import { useLanguage } from '../context/LanguageContext';
import VoiceInputButton from '../components/VoiceInputButton';
import DiagnosisBox from '../components/DiagnosisBox';
import { MapPin, Wrench, ShieldCheck, CheckCircle2, CreditCard, Phone, PhoneCall, MessageSquare, Navigation, Clock, AlertTriangle, Crosshair, Zap, Camera, Sparkles, Bot } from 'lucide-react';
import './Booking.css';

const Booking = () => {
  const { workerId } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const { startCall } = useCall();
  const { t, language } = useLanguage();

  // AI Diagnosis State Removed
  const [worker, setWorker] = useState(null);
  const [loading, setLoading] = useState(true);
  const [address, setAddress] = useState(user?.location || '');
  const [addressZone, setAddressZone] = useState('town');
  
  // AI Diagnosis Suggestion
  const [aiSuggested, setAiSuggested] = useState(null);
  const handleAiSuggestion = (suggestion) => {
    setSelectedCategory(suggestion.category);
    setSelectedSubServices([suggestion.subService]);
    setAiSuggested(suggestion.aiSuggested);
  };

  
  // AI Address Normalization
  const [aiAddressText, setAiAddressText] = useState('');
  const [aiAddressLoading, setAiAddressLoading] = useState(false);
  const [aiAddressResult, setAiAddressResult] = useState(null);
  const [showAiAddressConfirm, setShowAiAddressConfirm] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedSubService, setSelectedSubService] = useState('');
  const [selectedSubServices, setSelectedSubServices] = useState([]);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [serviceTier, setServiceTier] = useState('AutoHandyman');

  // Form submission and booking states
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [dispatchingModal, setDispatchingModal] = useState(false);
  const [createdBooking, setCreatedBooking] = useState(null);

  // GPS and Radial Dispatch State
  const savedUserLat = Number(user?.lat ?? user?.liveLocation?.coordinates?.[1]);
  const savedUserLng = Number(user?.lng ?? user?.liveLocation?.coordinates?.[0]);
  const hasSavedUserCoords =
    Number.isFinite(savedUserLat) && Number.isFinite(savedUserLng) && savedUserLat !== 0 && savedUserLng !== 0;

  const [userLat, setUserLat] = useState(hasSavedUserCoords ? savedUserLat : 9.8433);
  const [userLng, setUserLng] = useState(hasSavedUserCoords ? savedUserLng : 78.4809);
  const [gpsActive, setGpsActive] = useState(hasSavedUserCoords);
  const [locationSource, setLocationSource] = useState(hasSavedUserCoords ? 'saved' : 'detecting');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [workerDistance, setWorkerDistance] = useState(null);

  // Dispatch Engine Modal & Animation State
  const [dispatching, setDispatching] = useState(false);
  const [dispatchProgress, setDispatchProgress] = useState(0);
  const [dispatchStatusText, setDispatchStatusText] = useState('');
  const [assignedCaptain, setAssignedCaptain] = useState(null);
  const [activeBooking, setActiveBooking] = useState(null);

  // Payment Modal
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const fetchWorker = async () => {
      setLoading(true);
      try {
        const data = await apiService.getWorkerById(workerId);
        if (isMounted) {
          if (data && (data.worker || data)) {
            const wObj = data.worker || data;
            setWorker(wObj);
            setSelectedCategory(wObj.trade || '');
            if (wObj.subServices && wObj.subServices.length > 0) {
              setSelectedSubServices([wObj.subServices[0]]);
            }
          } else {
            const found = mockWorkers.find((w) => w.id === workerId || w._id === workerId);
            setWorker(found || null);
            if (found) {
              setSelectedCategory(found.trade || '');
              if (found.subServices && found.subServices.length > 0) {
                setSelectedSubServices([found.subServices[0]]);
              }
            }
          }
        }
      } catch (err) {
        console.warn('Backend worker fetch error, using fallback:', err.message);
        if (isMounted) {
          const found = mockWorkers.find((w) => w.id === workerId || w._id === workerId);
          setWorker(found || null);
          if (found) {
            setSelectedCategory(found.trade || '');
            if (found.subServices && found.subServices.length > 0) {
              setSelectedSubServices([found.subServices[0]]);
            }
          }
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchWorker();
    return () => { isMounted = false; };
  }, [workerId]);

  // Listen for real-time worker online/offline changes
  useEffect(() => {
    if (!socket || !workerId) return;
    const handleWorkerOnlineUpdate = (payload) => {
      if (!payload?.workerId) return;
      if (String(payload.workerId) === String(workerId)) {
        setWorker((prev) =>
          prev
            ? {
                ...prev,
                isOnline: payload.isOnline,
                isAvailable: payload.isAvailable ?? payload.isOnline,
                availability: payload.availability || (payload.isOnline ? 'available' : 'offline'),
                availabilityStatus: payload.isOnline ? 'Available' : 'Offline',
              }
            : prev
        );
      }
    };
    socket.on('worker-online-update', handleWorkerOnlineUpdate);
    return () => {
      socket.off('worker-online-update', handleWorkerOnlineUpdate);
    };
  }, [workerId]);

  // Haversine distance calculation
  const haversineKm = (lat1, lon1, lat2, lon2) => {
    if (
      lat1 === undefined || lat1 === null ||
      lon1 === undefined || lon1 === null ||
      lat2 === undefined || lat2 === null ||
      lon2 === undefined || lon2 === null
    ) return null;
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return parseFloat((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
  };

  // Detect user GPS live location with mobile fallback
  const handleDetectGPS = async () => {
    setGpsLoading(true);
    setGpsError('');
    try {
      const coords = await getUserCurrentLocation({ enableHighAccuracy: true, timeout: 8000 });
      const lat = coords.lat;
      const lng = coords.lng;
      setUserLat(lat);
      setUserLng(lng);
      setGpsActive(true);
      setGpsLoading(false);

      if (coords.source === 'ip') {
        setGpsError(`📍 Location detected via Mobile Network (${coords.city || 'Tamil Nadu'})`);
      }

      // Calculate distance to worker if GPS available
      if (worker?.lat && worker?.lng) {
        const dist = haversineKm(lat, lng, worker.lat, worker.lng);
        setWorkerDistance(dist);
      }
    } catch (err) {
      setGpsLoading(false);
      setGpsError('Could not get your location. Please check location permissions or click on the map to set location.');
      console.warn('GPS error:', err.message);
    }
  };


  const handleLocationConfirm = (structuredAddress) => {
    setAddress(structuredAddress.normalizedAddress || `${structuredAddress.doorNo || ''} ${structuredAddress.street || ''}, ${structuredAddress.villageName}, ${structuredAddress.talukName}, ${structuredAddress.districtName}`);
    setAddressZone(structuredAddress.districtZone || 'town');
    if (structuredAddress.lat && structuredAddress.lng) {
      setUserLat(structuredAddress.lat);
      setUserLng(structuredAddress.lng);
      setGpsActive(true);
      if (worker?.lat && worker?.lng) {
        const dist = haversineKm(structuredAddress.lat, structuredAddress.lng, worker.lat, worker.lng);
        setWorkerDistance(dist);
      }
    }
  };

  const categoryObj = HOME_SERVICES.find((s) => s.name === selectedCategory || s.name === worker?.trade) || HOME_SERVICES[0];

  const handleSubServiceToggle = (sub) => {
    setSelectedSubServices((prev) =>
      prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]
    );
  };

  if (loading) {
    return <div className="container py-8"><p className="text-center text-slate-500">Loading handyman details...</p></div>;
  }

  if (!worker) {
    return <div className="container py-8"><p className="text-center text-slate-500">Handyman not found.</p></div>;
  }

  const phoneNum = worker?.phone || '+919876543210';
  const cleanPhone = phoneNum.replace(/[^0-9]/g, '');
  const whatsappMessage = encodeURIComponent(
    `Hello ${worker?.name || 'Pro'}, I am dispatching a service request for ${worker?.trade} service on SmartFix.`
  );

  const saveLocalBooking = (newBooking) => {
    try {
      const existing = JSON.parse(localStorage.getItem('smartfix_bookings') || '[]');
      const filtered = existing.filter((b) => b._id !== newBooking._id && b.id !== newBooking._id);
      localStorage.setItem('smartfix_bookings', JSON.stringify([newBooking, ...filtered]));
    } catch (e) {
      console.warn('Failed to sync local booking storage:', e);
    }
  };

  const handleConfirmBooking = async (e) => {
    e.preventDefault();

    if (!isAuthenticated) {
      navigate('/login');
      return;
    }

    const workerIsOnline =
      worker &&
      worker.isOnline !== false &&
      worker.isAvailable !== false &&
      worker.availability !== 'offline' &&
      worker.availabilityStatus !== 'Offline';

    if (!workerIsOnline) {
      setErrorMsg('This technician is currently offline. Please choose an online technician or use instant auto-dispatch.');
      return;
    }

    if (!gpsActive || !userLat || !userLng) {
      setErrorMsg('📍 Please detect your live GPS location or pin your spot on the map before booking.');
      return;
    }

    if (!address) {
      setErrorMsg('Please enter your service address.');
      return;
    }

    // 5 KM DISTANCE RULE: Suggestions and dispatches strictly restricted to <= 5.0 km
    if (worker?.lat && worker?.lng && userLat && userLng) {
      const dist = haversineKm(userLat, userLng, worker.lat, worker.lng);
      if (dist !== null && dist > 5.0) {
        setErrorMsg(`⚠️ Handyman "${worker.name}" is ${dist} km away. Suggestions and dispatches are restricted to a maximum 5 km radius limit.`);
        return;
      }
    }

    setSubmitting(true);
    setErrorMsg('');
    setDispatchingModal(true);
    setDispatchProgress(30);

    const timer = setInterval(() => {
      setDispatchProgress((prev) => {
        if (prev >= 90) { clearInterval(timer); return 90; }
        return prev + 30;
      });
    }, 250);

    try {
      let zoneMultiplier = 1.0;
      if (addressZone === 'metro') zoneMultiplier = 1.2;
      else if (addressZone === 'rural') zoneMultiplier = 0.8;

      let computedPrice = Math.round((worker.ratePerHour || 250) * zoneMultiplier);
      if (aiSuggested && aiSuggested.priceMin) {
        computedPrice = aiSuggested.priceMin;
      }

      const dispatchRes = await apiService.requestDispatch({
        workerId: worker._id || worker.id,
        trade: worker.trade,
        pickupLat: userLat,
        pickupLng: userLng,
        address,
        subServices: selectedSubServices,
        notes,
        price: computedPrice,
        userLat,
        userLng,
        aiSuggested,
      });

      clearInterval(timer);
      setDispatchProgress(100);

      setTimeout(() => {
        setDispatchingModal(false);
        const fullBookingObj = {
          ...(dispatchRes.booking || {}),
          _id: dispatchRes.booking?._id || `b_${Date.now()}`,
          id: dispatchRes.booking?._id || `b_${Date.now()}`,
          workerName: worker.name,
          workerPhone: phoneNum,
          customerName: user?.name || 'Customer',
          trade: worker.trade,
          price: computedPrice,
          subServices: selectedSubServices,
          address,
          userLat,
          userLng,
          status: 'Confirmed',
        };
        setCreatedBooking(fullBookingObj);
        saveLocalBooking(fullBookingObj);

        // Broadcast to all active browsers / mobile devices via Socket.IO
        if (socket && socket.connected) {
          socket.emit('create-booking', fullBookingObj);
        }
      }, 400);
    } catch (err) {
      console.warn('Dispatch API error, executing offline matching:', err.message);
      clearInterval(timer);
      setDispatchProgress(100);

      setTimeout(() => {
        setDispatchingModal(false);
        const mockBookingObj = {
          _id: `b_${Date.now()}`,
          id: `b_${Date.now()}`,
          workerId: worker._id || worker.id,
          trade: worker.trade,
          workerName: worker.name,
          workerPhone: phoneNum,
          customerName: user?.name || 'Customer',
          subServices: selectedSubServices,
          address,
          userLat,
          userLng,
          notes,
          price: worker.ratePerHour,
          status: 'Confirmed',
          createdAt: new Date().toISOString(),
        };
        setCreatedBooking(mockBookingObj);
        saveLocalBooking(mockBookingObj);

        if (socket && socket.connected) {
          socket.emit('create-booking', mockBookingObj);
        }
      }, 400);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaymentSuccess = async (txnDetails) => {
    if (createdBooking?._id || createdBooking?.id) {
      const bId = createdBooking._id || createdBooking.id;
      try {
        await apiService.payBooking(bId, {
          paymentMethod: txnDetails.paymentMethod,
          transactionId: txnDetails.transactionId,
        });
      } catch (err) {
        console.warn('Backend pay error:', err.message);
      }
      const updated = { ...createdBooking, paymentStatus: 'Paid', paymentMethod: txnDetails.paymentMethod, transactionId: txnDetails.transactionId };
      setCreatedBooking(updated);
      saveLocalBooking(updated);
    }
  };

  if (createdBooking) {
    return (
      <div className="container booking-success-container">
        <div className="success-card">
          <CheckCircle2 size={64} color="#059669" />
          <h2>Booking Confirmed!</h2>
          <p className="success-desc">
            Your job ticket with <strong>{worker.name}</strong> ({worker.trade}) has been dispatched.
          </p>

          {/* 1-Hour Arrival Guarantee Banner */}
          <div className="one-hour-banner">
            <Clock size={20} color="#ffffff" />
            <div>
              <strong>1 Hour Arrival Guarantee</strong>
              <p>Your worker will arrive within 60 minutes of accepting this booking.</p>
            </div>
          </div>

          <div className="ticket-summary">
            <div className="ticket-row">
              <span>Handyman:</span>
              <strong>
                {worker.name} <span className="badge bg-success-subtle text-success border ms-1">🔒 {phoneNum ? `${phoneNum.substring(0, 6)}*****` : 'Secured'}</span>
              </strong>
            </div>
            <div className="ticket-row"><span>Service:</span> <strong>{worker.trade}</strong></div>
            <div className="ticket-row"><span>Service Address:</span> <strong>{address}</strong></div>
            <div className="ticket-row">
              <span>Your Live GPS:</span>
              <strong>
                {userLat && userLng
                  ? `${Number(userLat).toFixed(5)}, ${Number(userLng).toFixed(5)} (${locationSource === 'gps' ? 'Live GPS' : locationSource === 'ip' ? 'Network' : 'Pinned Spot'})`
                  : 'Not captured'}
              </strong>
            </div>
            <div className="ticket-row"><span>Estimated Rate:</span> <strong>₹{worker.ratePerHour}/hr</strong></div>
            <div className="ticket-row"><span>Booking Time:</span> <strong>{new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}</strong></div>
            <div className="ticket-row"><span>Status:</span> <span className="badge-pending">Pending Acceptance</span></div>
          </div>

          <div className="direct-contact-bar">
            <span>Direct Safe Contact (Privacy Protected):</span>
            <div className="contact-btn-group flex-wrap">
              <button
                type="button"
                className="btn btn-success btn-lg fw-bold rounded-3 d-flex align-items-center justify-content-center gap-2 shadow-sm w-100"
                onClick={() =>
                  startCall({
                    receiverId: worker._id || worker.id,
                    receiverName: worker.name,
                    receiverRole: worker.trade || 'Handyman Specialist',
                    receiverAvatar: worker.avatar,
                    receiverPhone: phoneNum,
                    bookingId: createdBooking?._id || createdBooking?.id,
                  })
                }
              >
                <PhoneCall size={18} /> Instant In-App Voice Call 📞
              </button>
            </div>
          </div>

          {/* Live GPS Tracker Map — both user + worker */}
          <div className="booking-live-tracker-section">
            <h3 style={{ fontSize: '1.1rem', margin: '20px 0 12px 0', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Navigation size={18} color="#2563eb" /> Live GPS Tracking
            </h3>
            <LiveTrackerMap booking={createdBooking} worker={worker} userLat={userLat} userLng={userLng} />
          </div>

          <div className="success-actions">
            <button className="pay-now-btn-primary" onClick={() => setShowPaymentModal(true)}>
              <CreditCard size={18} /> Pay Deposit / Full Amount Now
            </button>
            <button className="dashboard-btn-secondary" onClick={() => navigate('/customer-dashboard')}>
              Go to My Bookings
            </button>
          </div>
        </div>

        {showPaymentModal && (
          <PaymentModal
            booking={createdBooking}
            onClose={() => setShowPaymentModal(false)}
            onSuccess={handlePaymentSuccess}
          />
        )}
      </div>
    );
  }

  return (
    <div className="container booking-page">
      <h1>Book Professional Handyman</h1>

      {/* On-Demand Banner */}
      <div className="ondemand-header-banner">
        <Zap size={18} color="#f59e0b" />
        <span>
          <strong>On-Demand Booking</strong> — No scheduling needed. Your worker arrives within <strong>1 hour</strong> of accepting.
        </span>
        <div className="radius-badge">📍 5 km radius only</div>
      </div>

      {worker && (worker.isOnline === false || worker.isAvailable === false || worker.availability === 'offline' || worker.availabilityStatus === 'Offline') ? (
        <div className="alert alert-warning border-0 shadow-sm rounded-4 p-4 my-4">
          <h4 className="fw-bold text-dark mb-2 d-flex align-items-center gap-2">
            <AlertTriangle size={20} className="text-warning" /> Technician Currently Offline
          </h4>
          <p className="text-secondary mb-3">
            <strong>{worker.name}</strong> ({worker.trade}) is currently offline and not accepting direct bookings right now. Please select an online technician or use instant auto-dispatch.
          </p>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary fw-bold rounded-3 px-4" onClick={() => navigate('/customer/experts')}>
              Browse Online Technicians
            </button>
            <button type="button" className="btn btn-outline-primary fw-bold rounded-3 px-4" onClick={() => navigate(`/customer/book?category=${encodeURIComponent(worker.trade || '')}`)}>
              Auto-Match Nearest Online Pro
            </button>
          </div>
        </div>
      ) : user?.role === 'handyman' && (worker?._id === user?._id || worker?.id === user?.id || (worker?.trade && user?.trade && worker.trade.toLowerCase().trim() === user.trade.toLowerCase().trim())) ? (
        <div className="alert alert-warning border-0 shadow-sm rounded-4 p-4 my-4">
          <h4 className="fw-bold text-dark mb-2 d-flex align-items-center gap-2">
            <AlertTriangle size={20} className="text-warning" /> Same Trade Booking Restriction
          </h4>
          <p className="text-secondary mb-3">
            As a registered <strong>{user?.trade}</strong> partner on SmartFix, you cannot book yourself or another technician of your own trade. Please select a different service specialist for your home repairs (e.g. Electrician, Plumber, AC Tech, Carpenter, Painter, Cleaner).
          </p>
          <button type="button" className="btn btn-primary fw-bold rounded-3 px-4" onClick={() => navigate('/browse')}>
            Browse Other Service Specialists 🛠️
          </button>
        </div>
      ) : (
      <div className="booking-layout">
        {/* Left Column: Form & Map Picker */}
        <div className="booking-form-col">
          {errorMsg && <div className="error-alert"><AlertTriangle size={16} /> {errorMsg}</div>}

          <form className="booking-form" onSubmit={handleConfirmBooking}>

            {/* Live Doorstep Spot & Location Pin Map (Replaces District/Taluk/City) */}
            <div className="location-picker-card" style={{ background: '#ffffff', borderRadius: '16px', padding: '20px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
              <div className="d-flex align-items-center justify-content-between mb-2">
                <label style={{ fontWeight: '700', fontSize: '1rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
                  <MapPin size={18} color="#2563eb" />
                  Live Doorstep Spot & Location Map
                </label>
                <span className="badge bg-success-subtle text-success" style={{ fontSize: '0.78rem' }}>
                  GPS Live Navigation
                </span>
              </div>
              <p style={{ fontSize: '0.82rem', color: '#64748b', marginBottom: '12px' }}>
                Tap the GPS button or click anywhere on the map to pin your exact doorstep. The worker will use this live spot to navigate directly to you.
              </p>

              <div style={{ borderRadius: '12px', overflow: 'hidden', border: '1px solid #cbd5e1', marginBottom: '12px' }}>
                <LocationPickerMap
                  externalLat={userLat}
                  externalLng={userLng}
                  autoLocate={true}
                  onLocationSelect={(coords) => {
                    if (coords?.lat && coords?.lng) {
                      setUserLat(coords.lat);
                      setUserLng(coords.lng);
                      setGpsActive(true);
                      setLocationSource(coords.source || 'gps');
                      if (worker?.lat && worker?.lng) {
                        const dist = haversineKm(coords.lat, coords.lng, worker.lat, worker.lng);
                        setWorkerDistance(dist);
                      }
                    }
                  }}
                  onAddressSelect={(addr) => {
                    if (addr) setAddress(addr);
                  }}
                  initialAddress={address}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>
                  Door No. / Building / Landmark Details
                </label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="E.g. Flat 302, Green Towers, Opp. Temple"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  required
                />
                <small style={{ fontSize: '0.75rem', color: gpsActive ? '#059669' : '#64748b', fontWeight: 600 }}>
                  {gpsActive
                    ? `📍 Live Spot Confirmed (${locationSource === 'gps' ? 'Device GPS' : locationSource === 'ip' ? 'Network Approx' : 'Pinned on Map'}): ${Number(userLat).toFixed(5)}, ${Number(userLng).toFixed(5)}`
                    : '⏳ Detecting your live location — or tap on the map above to pin your spot.'}
                </small>
              </div>
            </div>

            <DiagnosisBox onApplySuggestion={handleAiSuggestion} zone={addressZone} />

            {/* Sub-Services Selection */}
            {categoryObj && (
              <div className="form-group booking-sub-services-box">
                <label className="sub-services-label">
                  <Wrench size={16} /> Select Required Sub-Services ({categoryObj.name}):
                </label>
                <div className="sub-services-booking-grid">
                  {categoryObj.subServices.map((sub) => {
                    const isSelected = selectedSubServices.includes(sub);
                    const isWorkerSpecialty = (worker.subServices || []).includes(sub);
                    return (
                      <div
                        key={sub}
                        className={`booking-sub-chip ${isSelected ? 'selected' : ''} ${!isWorkerSpecialty ? 'outside-skill' : ''}`}
                        onClick={() => handleSubServiceToggle(sub)}
                      >
                        <div className="chip-content-left">
                          <input type="checkbox" checked={isSelected} onChange={() => {}} />
                          <span className="sub-name">{sub}</span>
                        </div>
                        {isWorkerSpecialty ? (
                          <span className="expert-badge">✓ Pro Skill</span>
                        ) : (
                          <span className="outside-badge">⚠️ Specialty Notice</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                {selectedSubServices.some((s) => !(worker.subServices || []).includes(s)) && (
                  <div className="skill-warning-notice">
                    ⚠️ <strong>Notice:</strong> One or more selected tasks are outside {worker.name}&apos;s core listed specialties. The worker can review the request and accept or decline based on tool availability.
                  </div>
                )}
              </div>
            )}

            <div className="form-group">
              <label>Notes for Handyman (optional)</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Describe the issue or instructions..."
                rows={3}
              />
            </div>

            {/* 1-hour guarantee info */}
            <div className="one-hour-info-strip">
              <Clock size={16} color="#059669" />
              <span>Worker will arrive within <strong>1 hour</strong> of accepting. You don't need to pick a date or time — this is on-demand!</span>
            </div>

            <button
              type="submit"
              className="confirm-btn"
              disabled={submitting || !gpsActive}
            >
              {submitting
                ? 'Dispatching Request...'
                : !gpsActive
                ? '📍 Detect GPS to Enable Booking'
                : `Confirm & Dispatch Service — ₹${worker.ratePerHour}/hr`}
            </button>
          </form>

          {/* Dispatching Modal */}
          {dispatchingModal && (
            <div className="payment-modal-overlay" style={{ background: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(6px)' }}>
              <div
                className="payment-modal-content"
                style={{ maxWidth: '440px', width: '90%', padding: '32px', textAlign: 'center', borderRadius: '24px' }}
              >
                <div className="radar-spinner" style={{ margin: '0 auto 20px auto', width: '70px', height: '70px', borderRadius: '50%', border: '4px solid #3b82f6', borderTopColor: 'transparent', animation: 'spin 1s linear infinite' }}></div>
                <h3 style={{ fontSize: '1.3rem', color: '#0f172a', fontWeight: '800', marginBottom: '8px' }}>
                  🛰️ Dispatching On-Demand Handyman Engine
                </h3>
                <p style={{ color: '#64748b', fontSize: '0.92rem', marginBottom: '20px' }}>
                  Matching nearest verified pro for <strong>{worker?.name || 'Handyman'}</strong> within <strong>5 km</strong>...
                </p>
                <div style={{ width: '100%', background: '#e2e8f0', height: '10px', borderRadius: '10px', overflow: 'hidden', marginBottom: '12px' }}>
                  <div style={{ width: `${dispatchProgress}%`, background: 'linear-gradient(90deg, #3b82f6, #059669)', height: '100%', transition: 'width 0.4s ease' }}></div>
                </div>
                <div style={{ fontSize: '0.85rem', color: '#059669', fontWeight: '700' }}>
                  Searching active handymen within 5.0 km radius ({dispatchProgress}%)
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Handyman Summary Card */}
        <div className="booking-summary-col">
          <div className="summary-sticky-card">
            <div className="worker-summary-header">
              <span className="summary-avatar">👨‍🔧</span>
              <div>
                <h3>Verified Service Specialist</h3>
                <p className="summary-trade"><Wrench size={14} /> {worker.trade || selectedCategory} Expert</p>
                <p className="summary-location"><MapPin size={14} /> Doorstep Service (Tamil Nadu)</p>
                <p className="summary-phone" style={{ color: '#059669', fontSize: '0.8rem', fontWeight: '600' }}>
                  🔒 Identity revealed after acceptance
                </p>
              </div>
            </div>

            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px', margin: '10px 0', fontSize: '0.78rem', color: '#475569', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ShieldCheck size={18} color="#059669" className="flex-shrink-0" />
              <span>Technician details & ratings are revealed once the specialist accepts your request to prevent fake reviews and bias.</span>
            </div>

            {/* Quick Contact Buttons Removed: Now revealed only after Worker accepts booking on Dashboard */}
            <div className="summary-quick-contact" style={{ display: 'none' }}>
            </div>

            <hr />

            {/* 1 Hour Arrival Card */}
            <div className="summary-1hr-card">
              <Clock size={20} color="#f59e0b" />
              <div>
                <strong>1-Hour Arrival Guarantee</strong>
                <p>Worker arrives within 60 mins</p>
              </div>
            </div>

            <div className="price-breakdown">
              <div className="price-row">
                <span>Service Rate</span>
                <span>₹{worker.ratePerHour}</span>
              </div>
              <div className="price-row" style={{ color: '#64748b', fontSize: '0.85rem' }}>
                <span>SmartFix Fee (10% Commission)</span>
                <span>₹{Math.round(worker.ratePerHour * 0.10)}</span>
              </div>
              <div className="price-row" style={{ color: '#059669', fontSize: '0.85rem', fontWeight: '600' }}>
                <span>Handyman Net Payout (90% Share)</span>
                <span>₹{worker.ratePerHour - Math.round(worker.ratePerHour * 0.10)}</span>
              </div>
              <div className="price-row total-price-row">
                <span>Total Amount Payable</span>
                <span className="total-val">₹{worker.ratePerHour}</span>
              </div>
            </div>

            {/* 5km radius info */}
            <div className="radius-info-card">
              <Navigation size={16} color="#2563eb" />
              <span>Booking available within <strong>5 km</strong> of your GPS location</span>
            </div>

            <div className="guarantee-badge">
              <ShieldCheck size={20} color="#059669" />
              <div>
                <strong>SmartFix Guarantee</strong>
                <p>100% money-back satisfaction protection.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};

export default Booking;
