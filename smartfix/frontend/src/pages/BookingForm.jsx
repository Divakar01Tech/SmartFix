import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiService } from '../services/api';
import LocationPickerMap from '../components/LocationPickerMap';
import NearbyWorkers from '../components/NearbyWorkers';
import VoiceBookingButton from '../components/VoiceBookingButton';
import AppliancePassportModal from '../components/AppliancePassportModal';
import { Wrench, MapPin, Calendar, Clock, AlertCircle, CheckCircle2, ShieldCheck, ArrowLeft, Send, Sparkles, RefreshCw } from 'lucide-react';

export default function BookingForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const queryCategory = searchParams.get('category') || '';
  const querySubService = searchParams.get('subService') || '';
  const queryNotes = searchParams.get('notes') || searchParams.get('problem') || '';

  // Catalog State
  const [categories, setCategories] = useState([]);
  const [catLoading, setCatLoading] = useState(true);

  // Form Fields
  const [selectedCategory, setSelectedCategory] = useState(queryCategory);
  const [selectedSubService, setSelectedSubService] = useState(querySubService);
  const [description, setDescription] = useState(queryNotes);
  const [address, setAddress] = useState('');
  const [coordinates, setCoordinates] = useState({ lat: 9.8433, lng: 78.4809 }); // Default Tamil Nadu (Sivagangai center)
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [locationSource, setLocationSource] = useState('detecting');

  // Scheduling
  const [scheduledDate, setScheduledDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [scheduledTime, setScheduledTime] = useState('Immediate (within 1 hour)');

  // Submission & State Machine
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [geoError, setGeoError] = useState('');

  // AI Quote Estimator State
  const [aiEstimate, setAiEstimate] = useState(null);
  const [aiEstimateLoading, setAiEstimateLoading] = useState(false);
  const [aiEstimateError, setAiEstimateError] = useState('');

  // Emergency Triage State (Prompt 3)
  const [triage, setTriage] = useState(null);
  const [triageLoading, setTriageLoading] = useState(false);
  const [precautionChecked, setPrecautionChecked] = useState(false);

  // Appliance Passport State (Prompt 9)
  const [selectedAppliance, setSelectedAppliance] = useState(null);
  const [showApplianceModal, setShowApplianceModal] = useState(false);

  const handleSelectAppliance = (app) => {
    setSelectedAppliance(app);
    if (app.category.includes('Air Condition') || app.category === 'AC') {
      setSelectedCategory('AC Repair');
    } else if (app.category.includes('Plumbing')) {
      setSelectedCategory('Plumbing');
    } else if (app.category.includes('Inverter') || app.category.includes('Television')) {
      setSelectedCategory('Electrical Repairs');
    } else {
      setSelectedCategory('Appliance Repair');
    }
    if (!description) {
      setDescription(`Service request for ${app.brand} ${app.category} (${app.modelNumber || app.capacityOrSpecs || ''}).`);
    }
  };

  // Debounced real-time emergency triage preview (600ms)
  useEffect(() => {
    const text = description.trim();
    if (!text || text.length < 5) {
      setTriage(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setTriageLoading(true);
        const result = await apiService.previewBookingTriage(text, selectedCategory);
        if (result && (result.level === 'urgent' || result.level === 'critical')) {
          setTriage(result);
        } else {
          setTriage(null);
        }
      } catch (err) {
        // Degrade gracefully on network or offline
      } finally {
        setTriageLoading(false);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [description, selectedCategory]);

  // Voice Intent Auto-Fill Handler (Prompt 6)
  const handleVoiceIntentExtracted = (intent) => {
    if (!intent) return;
    if (intent.category) setSelectedCategory(intent.category);
    if (intent.subService) setSelectedSubService(intent.subService);
    if (intent.issueDescription) setDescription(intent.issueDescription);
    if (intent.preferredDate) setScheduledDate(intent.preferredDate);
    if (intent.preferredTime) {
      if (intent.preferredTime === 'immediate') setScheduledTime('Immediate (within 1 hour)');
      else if (intent.preferredTime === 'morning') setScheduledTime('Morning (9 AM - 12 PM)');
      else if (intent.preferredTime === 'afternoon') setScheduledTime('Afternoon (1 PM - 4 PM)');
      else if (intent.preferredTime === 'evening') setScheduledTime('Evening (5 PM - 8 PM)');
    }
    if (intent.urgency && (intent.urgency.level === 'urgent' || intent.urgency.level === 'critical')) {
      setTriage(intent.urgency);
    }
    if (intent.missingFields?.includes('address')) {
      setTimeout(() => {
        document.getElementById('doorstepAddressInput')?.focus();
      }, 100);
    }
  };

  const handleGetAiEstimate = async () => {
    if (!selectedCategory && !description.trim()) {
      setAiEstimateError('Please select a service or type a short problem description.');
      return;
    }
    setAiEstimateLoading(true);
    setAiEstimateError('');
    try {
      const data = await apiService.getAiRepairEstimate(selectedCategory, description.trim());
      setAiEstimate(data);
    } catch (err) {
      setAiEstimateError('Could not fetch AI quote estimate. Standard rates will apply.');
    } finally {
      setAiEstimateLoading(false);
    }
  };

  // Load Categories from Database
  useEffect(() => {
    const loadCategories = async () => {
      setCatLoading(true);
      try {
        const list = await apiService.getCategories();
        setCategories(list || []);
        if (!selectedCategory && list && list.length > 0) {
          setSelectedCategory(list[0].name);
        }
      } catch (err) {
        console.warn('Failed to load categories:', err.message);
      } finally {
        setCatLoading(false);
      }
    };
    loadCategories();
  }, []);

  // Update selected subservice if category changes
  const activeCategoryObj = categories.find((c) => c.name === selectedCategory);
  const availableSubServices = activeCategoryObj?.subServices || [];

  const handleLocationPicked = (coords) => {
    if (coords?.lat && coords?.lng) {
      setCoordinates({ lat: coords.lat, lng: coords.lng });
      setLocationConfirmed(true);
      setLocationSource(coords.source || 'gps');
      setGeoError('');
    }
  };

  const handleAddressPicked = (addr) => {
    if (addr) {
      setAddress(addr);
      setGeoError('');
    }
  };

  const handleSubmitBooking = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setGeoError('');

    if (!selectedCategory) {
      setErrorMessage(t('select_category_err', 'Please select a service category.'));
      return;
    }
    if (!address.trim()) {
      setErrorMessage(t('enter_address_err', 'Please pin your doorstep location on the map or enter your address.'));
      return;
    }

    if (triage?.level === 'critical' && !precautionChecked) {
      setErrorMessage(t('emergency_precaution_ack_required', '⚠️ Immediate safety alert: Please review the emergency instructions and check the safety precaution box before submitting.'));
      return;
    }

    setSubmitting(true);

    try {
      const bookingData = {
        category: selectedCategory,
        trade: selectedCategory,
        subService: selectedSubService || (availableSubServices[0]?.name || availableSubServices[0] || selectedCategory),
        description: description.trim() || `${selectedCategory} service request`,
        address: address.trim(),
        state: 'Tamil Nadu',
        pickupLat: coordinates.lat,
        pickupLng: coordinates.lng,
        userLat: coordinates.lat,
        userLng: coordinates.lng,
        location: {
          type: 'Point',
          coordinates: [coordinates.lng, coordinates.lat],
        },
        scheduledDate,
        scheduledTime,
        appliance: selectedAppliance?._id || undefined,
      };

      const createdBooking = await apiService.createBooking(bookingData);
      const bookingId = createdBooking._id || createdBooking.id;

      // Navigate to Booking Status / Timeline Journey page
      navigate(`/booking/${bookingId}/status`);
    } catch (err) {
      // Check for Tamil Nadu geographic boundary rejection
      const msg = err.message || '';
      if (
        msg.toLowerCase().includes('tamil nadu') ||
        msg.toLowerCase().includes('outside') ||
        msg.toLowerCase().includes('geocod')
      ) {
        setGeoError(msg);
      } else {
        setErrorMessage(msg || t('booking_create_failed', 'Unable to create booking. Please try again.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container py-4" style={{ maxWidth: '960px', minHeight: '80vh' }}>
      <div className="d-flex align-items-center justify-content-between mb-4">
        <div>
          <Link to="/services" className="text-decoration-none text-muted small d-inline-flex align-items-center gap-1 mb-1">
            <ArrowLeft size={16} />
            <span>{t('back_to_services', 'Back to Service Catalog')}</span>
          </Link>
          <h1 className="h3 fw-bold text-dark mb-0">
            {t('book_home_service', 'Schedule On-Demand Service')}
          </h1>
          <p className="text-muted small mb-0">
            {t('step3_desc', 'Step 3 of 8: Confirm service location & dispatch certified nearby worker')}
          </p>
        </div>
        <div className="d-none d-md-block text-end">
          <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-3 py-2 rounded-pill">
            <ShieldCheck size={16} className="me-1 inline-block" />
            {t('tn_service_zone', 'Tamil Nadu Zone Protected')}
          </span>
        </div>
      </div>

      {/* Tamil Nadu Geocoding Error Banner */}
      {geoError && (
        <div className="alert alert-danger shadow-sm border-danger rounded-3 d-flex align-items-start gap-3 p-3 mb-4" role="alert">
          <AlertCircle size={24} className="text-danger flex-shrink-0 mt-1" />
          <div>
            <h5 className="alert-heading fw-bold mb-1">
              {t('outside_tn_title', 'Geographic Boundary Error')}
            </h5>
            <p className="mb-1 small">{geoError}</p>
            <p className="mb-0 small text-muted">
              {t('tn_restriction_note', 'SmartFix operates exclusively inside Tamil Nadu state districts (e.g. Sivagangai, Madurai, Chennai). Please pin a location inside Tamil Nadu.')}
            </p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="alert alert-warning py-2 px-3 small d-flex align-items-center gap-2 mb-4">
          <AlertCircle size={18} className="flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmitBooking}>
        <div className="row g-4">
          {/* Left Column: Form Details */}
          <div className="col-12 col-lg-7">
            <div className="card border-0 shadow-sm rounded-4 p-4 mb-4 bg-white">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <h2 className="h5 fw-bold text-dark mb-0 d-flex align-items-center gap-2">
                  <Wrench size={20} className="text-primary" />
                  <span>{t('service_details_header', '1. Select Category & Service')}</span>
                </h2>
                <div className="d-flex align-items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary rounded-pill d-flex align-items-center gap-1 shadow-2xs"
                    onClick={() => setShowApplianceModal(true)}
                  >
                    <span>🛡️ {t('appliance_passport', 'Appliance Passport')}</span>
                  </button>
                  <VoiceBookingButton onIntentExtracted={handleVoiceIntentExtracted} />
                </div>
              </div>

              {/* Linked Appliance Banner */}
              {selectedAppliance && (
                <div className="alert alert-primary py-2 px-3 rounded-3 d-flex align-items-center justify-content-between mb-3 small">
                  <div>
                    <strong>🛡️ {t('linked_appliance', 'Linked Appliance')}:</strong> {selectedAppliance.brand} {selectedAppliance.category} ({selectedAppliance.qrCodeId})
                    {selectedAppliance.capacityOrSpecs && <span className="text-muted ms-1">- {selectedAppliance.capacityOrSpecs}</span>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-link text-primary p-0 text-decoration-none fw-semibold"
                    onClick={() => setSelectedAppliance(null)}
                  >
                    {t('unlink', 'Unlink')}
                  </button>
                </div>
              )}

              {/* Service Category */}
              <div className="mb-3">
                <label className="form-label small fw-semibold text-muted">
                  {t('select_category_label', 'Service Trade')}
                </label>
                {catLoading ? (
                  <div className="text-muted small">{t('loading_categories', 'Loading trade categories...')}</div>
                ) : (
                  <select
                    className="form-select"
                    value={selectedCategory}
                    onChange={(e) => {
                      setSelectedCategory(e.target.value);
                      setSelectedSubService('');
                    }}
                    required
                  >
                    <option value="">-- {t('select_trade', 'Select Trade')} --</option>
                    {categories.map((cat) => (
                      <option key={cat.name} value={cat.name}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Sub Service from DB */}
              {availableSubServices.length > 0 && (
                <div className="mb-3">
                  <label className="form-label small fw-semibold text-muted">
                    {t('sub_service_label', 'Specific Sub-Service')}
                  </label>
                  <select
                    className="form-select"
                    value={selectedSubService}
                    onChange={(e) => setSelectedSubService(e.target.value)}
                  >
                    <option value="">{t('general_repair_option', 'General Inspection & Repair')}</option>
                    {availableSubServices.map((sub, idx) => {
                      const subName = typeof sub === 'string' ? sub : sub.name || '';
                      return (
                        <option key={idx} value={subName}>
                          {subName}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {/* Issue Description */}
              <div className="mb-3">
                <label className="form-label small fw-semibold text-muted">
                  {t('issue_description_label', 'Describe the Problem / Symptoms')}
                </label>
                <textarea
                  className="form-control"
                  rows={3}
                  placeholder={t(
                    'issue_desc_ph',
                    'E.g. Main tap dripping continuously, water leakage near sink valve, please bring pipe sealant.'
                  )}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />

                {/* AI Cost & Duration Predictor Trigger */}
                <div className="mt-2 d-flex align-items-center justify-content-between">
                  <button
                    type="button"
                    onClick={handleGetAiEstimate}
                    disabled={aiEstimateLoading}
                    className="btn btn-sm text-primary border border-primary-subtle bg-primary-subtle d-inline-flex align-items-center gap-1 rounded-pill px-3 py-1 fw-semibold shadow-2xs"
                    style={{ fontSize: '0.8rem' }}
                  >
                    <Sparkles size={14} className={aiEstimateLoading ? 'animate-spin' : ''} />
                    {aiEstimateLoading ? 'Calculating AI Estimate...' : '✨ Get AI Cost & Time Estimate'}
                  </button>
                  {aiEstimate && (
                    <button
                      type="button"
                      onClick={() => setAiEstimate(null)}
                      className="btn btn-sm btn-link text-muted p-0 text-decoration-none"
                      style={{ fontSize: '0.75rem' }}
                    >
                      Hide Estimate
                    </button>
                  )}
                </div>

                {aiEstimateError && (
                  <div className="text-danger small mt-1" style={{ fontSize: '0.78rem' }}>
                    {aiEstimateError}
                  </div>
                )}

                {/* AI Estimate Result Card */}
                {aiEstimate && (
                  <div className="mt-3 p-3 rounded-3 border" style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}>
                    <div className="d-flex align-items-center justify-content-between pb-2 border-bottom mb-2">
                      <span className="fw-bold text-dark d-flex align-items-center gap-1" style={{ fontSize: '0.85rem' }}>
                        <Sparkles size={15} className="text-primary" /> SmartFix AI Repair Estimate
                      </span>
                      <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                        {aiEstimate.complexity || 'Moderate'} Complexity
                      </span>
                    </div>

                    <div className="row g-2 text-center my-1">
                      <div className="col-6">
                        <div className="p-2 bg-white rounded-2 border">
                          <small className="text-muted d-block" style={{ fontSize: '0.72rem' }}>Estimated Cost</small>
                          <span className="fw-bold text-success fs-6">
                            ₹{aiEstimate.minCost} - ₹{aiEstimate.maxCost}
                          </span>
                        </div>
                      </div>
                      <div className="col-6">
                        <div className="p-2 bg-white rounded-2 border">
                          <small className="text-muted d-block" style={{ fontSize: '0.72rem' }}>Expected Duration</small>
                          <span className="fw-bold text-dark fs-6">
                            {aiEstimate.estimatedDuration}
                          </span>
                        </div>
                      </div>
                    </div>

                    {aiEstimate.likelyParts && aiEstimate.likelyParts.length > 0 && (
                      <div className="mt-2 text-start">
                        <span className="text-muted d-block mb-1" style={{ fontSize: '0.74rem' }}>
                          📦 Likely Parts / Consumables:
                        </span>
                        <div className="d-flex flex-wrap gap-1">
                          {aiEstimate.likelyParts.map((part, idx) => (
                            <span key={idx} className="badge bg-white text-secondary border rounded-pill px-2 py-1" style={{ fontSize: '0.7rem' }}>
                              {part}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {aiEstimate.safetyTip && (
                      <div className="mt-2 p-2 rounded-2 bg-amber-50 border border-amber-200 text-start" style={{ background: '#fffbeb', borderColor: '#fef3c7', fontSize: '0.76rem', color: '#92400e' }}>
                        🛡️ <strong>Safety Advice:</strong> {aiEstimate.safetyTip.en || aiEstimate.safetyTip}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Scheduling */}
              <div className="row g-2 mb-2">
                <div className="col-12 col-sm-6">
                  <label className="form-label small fw-semibold text-muted">
                    {t('booking_date_label', 'Service Date')}
                  </label>
                  <input
                    type="date"
                    className="form-control"
                    value={scheduledDate}
                    min={new Date().toISOString().split('T')[0]}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    required
                  />
                </div>
                <div className="col-12 col-sm-6">
                  <label className="form-label small fw-semibold text-muted">
                    {t('booking_time_label', 'Preferred Arrival Slot')}
                  </label>
                  <select
                    className="form-select"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                  >
                    <option value="Immediate (within 1 hour)">Immediate (1-Hour Arrival Guarantee)</option>
                    <option value="09:00 AM - 12:00 PM">Morning (09:00 AM - 12:00 PM)</option>
                    <option value="12:00 PM - 03:00 PM">Afternoon (12:00 PM - 03:00 PM)</option>
                    <option value="03:00 PM - 06:00 PM">Evening (03:00 PM - 06:00 PM)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* 2. Live Map Location & Doorstep Pinning (Replaces District/Taluk/City) */}
            <div className="card border-0 shadow-sm rounded-4 p-4 mb-4 bg-white">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <h2 className="h5 fw-bold text-dark mb-0 d-flex align-items-center gap-2">
                  <MapPin size={20} className="text-primary" />
                  <span>{t('service_location_header', '2. Live Doorstep Location (Map & GPS)')}</span>
                </h2>
                <span className="badge bg-success-subtle text-success small px-2 py-1 rounded-pill">
                  Live GPS Navigation
                </span>
              </div>
              <p className="text-muted small mb-3">
                {t(
                  'live_spot_helper',
                  'Pin your exact location on the map below. The worker will use this live spot for direct Google Maps doorstep navigation (district, taluk & city are auto-detected).'
                )}
              </p>

              {/* Interactive Live Spot Map */}
              <div className="border rounded-4 overflow-hidden mb-3 shadow-xs">
                <LocationPickerMap
                  externalLat={coordinates.lat}
                  externalLng={coordinates.lng}
                  autoLocate={true}
                  onLocationSelect={handleLocationPicked}
                  onAddressSelect={handleAddressPicked}
                  initialAddress={address}
                />
              </div>

              {/* Coordinates & Doorstep / Landmark Address Input */}
              <div className="p-3 bg-light rounded-3 border mb-3">
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <span className="small fw-bold text-dark">
                    {locationConfirmed
                      ? `📍 Live Spot Confirmed (${locationSource === 'gps' ? 'Device GPS' : locationSource === 'ip' ? 'Network Approx' : 'Pinned'}):`
                      : '⏳ Detecting Live Spot Coordinates:'}
                  </span>
                  <span className={`badge font-monospace px-2 py-1 ${locationConfirmed ? 'bg-success' : 'bg-primary'}`}>
                    {coordinates.lat.toFixed(5)}, {coordinates.lng.toFixed(5)}
                  </span>
                </div>

                <label className="form-label small fw-semibold text-muted mb-1">
                  {t('detailed_address_label', 'House / Flat / Street / Landmark Details')}
                </label>
                <input
                  type="text"
                  id="doorstepAddressInput"
                  className="form-control"
                  placeholder={t(
                    'address_placeholder',
                    'E.g. Flat 4B, Kaveri Street, Opp. Main Bus Stand'
                  )}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  required
                />
                <span className="form-text small text-muted">
                  {t(
                    'address_helper',
                    'Provide any specific apartment, gate, or landmark instructions to help the worker reach your spot effortlessly.'
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Order Summary, Anonymous Nearby Workers & Submit */}
          <div className="col-12 col-lg-5">
            {/* Anonymous Nearby Workers Widget */}
            <div className="mb-4">
              <NearbyWorkers
                lat={coordinates.lat}
                lng={coordinates.lng}
                category={selectedCategory}
              />
            </div>

            {/* Quick Summary Card */}
            <div className="card border-0 shadow-sm rounded-4 p-4 mb-4 bg-white border">
              <h3 className="h6 fw-bold text-dark mb-3">📋 Booking Dispatch Summary</h3>
              <div className="d-flex justify-content-between small text-muted mb-2">
                <span>Selected Trade:</span>
                <span className="fw-semibold text-dark">{selectedCategory || 'Not Selected'}</span>
              </div>
              <div className="d-flex justify-content-between small text-muted mb-2">
                <span>Arrival Guarantee:</span>
                <span className="fw-semibold text-success">Within 60 Minutes ⏱️</span>
              </div>
              <div className="d-flex justify-content-between small text-muted mb-2">
                <span>Live Spot Pinned:</span>
                <span className="fw-semibold text-primary font-monospace">
                  {coordinates.lat.toFixed(3)}, {coordinates.lng.toFixed(3)}
                </span>
              </div>
              <div className="d-flex justify-content-between small text-muted mb-3">
                <span>Privacy Shield:</span>
                <span className="badge bg-info-subtle text-info-emphasis">Worker revealed upon acceptance</span>
              </div>
              <hr className="my-2" />
              <div className="d-flex justify-content-between align-items-center pt-1">
                <span className="fw-bold text-dark">Estimated Service Rate:</span>
                <span className="h5 fw-bold text-primary mb-0">₹350 - ₹500</span>
              </div>
            </div>

            {/* Prompt 3: Emergency Triage Safety Alert Banner */}
            {triage && (triage.level === 'urgent' || triage.level === 'critical') && (
              <div
                className={`p-3 rounded-4 mb-4 border ${triage.level === 'critical' ? 'bg-danger-subtle border-danger text-danger-emphasis' : 'bg-warning-subtle border-warning text-warning-emphasis'}`}
                style={{ boxShadow: '0 4px 14px rgba(220, 38, 38, 0.15)' }}
              >
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <div className="d-flex align-items-center gap-2 fw-bold">
                    <span style={{ fontSize: '1.2rem' }}>⚠️</span>
                    <span>
                      {triage.level === 'critical' ? 'CRITICAL SAFETY ALERT / அவசர எச்சரிக்கை' : 'URGENT ATTENTION / அவசர பாதுகாப்பு அறிவுரை'}
                    </span>
                  </div>
                  <span className={`badge ${triage.level === 'critical' ? 'bg-danger text-white' : 'bg-warning text-dark'} text-uppercase`}>
                    {triage.level}
                  </span>
                </div>

                {triage.safetyTip?.en && (
                  <p className="small mb-1 fw-medium" style={{ lineHeight: 1.4 }}>
                    <strong>Action:</strong> {triage.safetyTip.en}
                  </p>
                )}
                {triage.safetyTip?.ta && (
                  <p className="small mb-2" style={{ lineHeight: 1.4, color: '#991b1b' }}>
                    <strong>முன்னெச்சரிக்கை:</strong> {triage.safetyTip.ta}
                  </p>
                )}

                {triage.emergencyHelpline && (
                  <div className="d-flex flex-wrap gap-2 my-2">
                    <a
                      href={`tel:${triage.emergencyHelpline}`}
                      className="btn btn-danger btn-sm fw-bold rounded-pill px-3 py-1 d-inline-flex align-items-center gap-1 text-decoration-none"
                    >
                      📞 Call Helpline {triage.emergencyHelpline}
                    </a>
                    <a
                      href="tel:112"
                      className="btn btn-outline-danger btn-sm fw-bold rounded-pill px-3 py-1 text-decoration-none"
                    >
                      🚨 National Emergency (112)
                    </a>
                  </div>
                )}

                {triage.level === 'critical' && (
                  <div className="form-check mt-3 pt-2 border-top border-danger-subtle">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="precautionCheck"
                      checked={precautionChecked}
                      onChange={(e) => setPrecautionChecked(e.target.checked)}
                    />
                    <label className="form-check-label small fw-semibold text-danger-emphasis" htmlFor="precautionCheck">
                      I have taken safety precautions and still want to book a technician / நான் பாதுகாப்பு நடவடிக்கைகளை எடுத்துள்ளேன், தொடர்ந்து புக் செய்ய விரும்புகிறேன்.
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              className="btn btn-primary w-100 py-3 rounded-4 fw-bold shadow-sm d-flex align-items-center justify-content-center gap-2"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <span className="spinner-border spinner-border-sm" role="status" />
                  <span>{t('dispatching_worker', 'Validating Address & Dispatching...')}</span>
                </>
              ) : (
                <>
                  <Send size={18} />
                  <span>{t('confirm_and_book', 'Confirm Booking (Dispatch Pro)')}</span>
                </>
              )}
            </button>
            <p className="text-center text-muted small mt-2 mb-0" style={{ fontSize: '0.8rem' }}>
              {t('booking_terms_privacy', 'Status will start as "Pending". Free cancellation before technician is En Route.')}
            </p>
          </div>
        </div>
      </form>

      {/* Appliance Passport Modal */}
      <AppliancePassportModal
        isOpen={showApplianceModal}
        onClose={() => setShowApplianceModal(false)}
        onSelectAppliance={handleSelectAppliance}
      />
    </div>
  );
}
