const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const User = require('../models/User');
const jwt = require('jsonwebtoken');

// Utility: Calculate Haversine distance in meters
function getDistanceFromLatLonInMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Radius of the earth in m
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * 
    Math.sin(dLon/2) * Math.sin(dLon/2); 
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)); 
  return R * c; // Distance in meters
}

function isWorkerApproved(workerDoc) {
  if (!workerDoc || workerDoc.isBlocked || workerDoc.isSuspended) return false;
  const vStatus = String(workerDoc.verificationStatus || '').toLowerCase();
  const oStatus = String(workerDoc.overallStatus || '').toLowerCase();
  return (
    workerDoc.isApproved === true ||
    vStatus === 'approved' ||
    vStatus === 'verified' ||
    oStatus === 'approved'
  );
}

let stalePresenceInterval = null;

function initLocationSocket(io) {
  // Track live socket connections per workerId for real-time online/offline monitoring
  const onlineWorkerSockets = new Map();
  const offlineTimers = new Map();

  const updateWorkerPresenceInDb = async (workerId, { isOnline, availability, manualOffline, lat, lng }) => {
    if (mongoose.connection.readyState !== 1) return null;
    const nextAvail = availability || (isOnline ? 'available' : 'offline');
    const nextStatus = nextAvail.charAt(0).toUpperCase() + nextAvail.slice(1);
    const update = {
      isOnline: !!isOnline,
      isAvailable: nextAvail === 'available',
      availability: nextAvail,
      availabilityStatus: nextStatus,
      lastSeenAt: new Date(),
    };
    if (typeof manualOffline === 'boolean') {
      update.manualOffline = manualOffline;
    }
    if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      update.lat = Number(lat);
      update.lng = Number(lng);
      update.locationUpdatedAt = new Date();
      update.currentLocation = { type: 'Point', coordinates: [Number(lng), Number(lat)] };
      update.locationPoint = { type: 'Point', coordinates: [Number(lng), Number(lat)] };
    }
    const updated = await User.findByIdAndUpdate(workerId, { $set: update }, { new: true }).lean().catch(() => null);
    io.emit('worker-online-update', {
      workerId: String(workerId),
      isOnline: update.isOnline,
      isAvailable: update.isAvailable,
      availability: update.availability,
      availabilityStatus: update.availabilityStatus,
      lastSeenAt: update.lastSeenAt,
    });
    return updated;
  };

  // Sweep stale workers whose last heartbeat > 90s and who have no active socket
  if (stalePresenceInterval) clearInterval(stalePresenceInterval);
  stalePresenceInterval = setInterval(async () => {
    if (mongoose.connection.readyState !== 1) return;
    try {
      const cutoff = new Date(Date.now() - 90 * 1000);
      const staleWorkers = await User.find({
        role: { $in: ['handyman', 'worker'] },
        isOnline: true,
        $or: [{ lastSeenAt: { $lt: cutoff } }, { lastSeenAt: null }],
      })
        .select('_id')
        .lean();

      for (const w of staleWorkers) {
        const wId = String(w._id);
        const activeSet = onlineWorkerSockets.get(wId);
        if (!activeSet || activeSet.size === 0) {
          await updateWorkerPresenceInDb(wId, {
            isOnline: false,
            availability: 'offline',
            manualOffline: false,
          });
        }
      }
    } catch (err) {
      console.warn('Worker stale presence sweep notice:', err.message);
    }
  }, 30000);

  // 1. & 2. Socket authentication middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Authentication error: Token missing'));
    }
    try {
      const JWT_SECRET = process.env.JWT_SECRET || 'smartfix_secret_key_2026';
      const decoded = jwt.verify(token, JWT_SECRET);
      const role = (decoded.role === 'handyman' ? 'worker' : (decoded.role || 'customer')).toLowerCase();
      socket.user = { userId: String(decoded.id || decoded.userId), role };
      next();
    } catch (err) {
      return next(new Error('Authentication error: Invalid token'));
    }
  });

  // Memory map to throttle location updates per booking (Requirement 4)
  const locationThrottler = new Map();

  io.on('connection', async (socket) => {
    const userId = socket.user.userId;
    const role = socket.user.role;
    console.log(`⚡ Authenticated Socket connected: ${socket.id} (User: ${userId}, Role: ${role})`);

    socket.join(`user-${userId}`);

    // Worker presence registration on connect
    if (role === 'worker') {
      socket.join(`worker-${userId}`);
      if (offlineTimers.has(userId)) {
        clearTimeout(offlineTimers.get(userId));
        offlineTimers.delete(userId);
      }
      if (!onlineWorkerSockets.has(userId)) {
        onlineWorkerSockets.set(userId, new Set());
      }
      onlineWorkerSockets.get(userId).add(socket.id);

      try {
        if (mongoose.connection.readyState === 1) {
          const workerDoc = await User.findById(userId).select('isApproved verificationStatus overallStatus isBlocked isSuspended manualOffline isOnline availability').lean();
          if (isWorkerApproved(workerDoc) && !workerDoc.manualOffline) {
            await updateWorkerPresenceInDb(userId, {
              isOnline: true,
              availability: workerDoc.availability === 'busy' ? 'busy' : 'available',
              manualOffline: false,
            });
          }
        }
      } catch (err) {
        console.warn('Worker connect presence error:', err.message);
      }
    }

    // Join user-specific room
    socket.on('join-user', () => {
      const room = `user-${userId}`;
      socket.join(room);
      if (role === 'worker') {
        socket.join(`worker-${userId}`);
      }
    });

    // Join admin room
    socket.on('join-admin-room', () => {
      if (role === 'admin') {
        socket.join('admin-room');
      }
    });

    // Worker live presence heartbeat (monitors active browser tab & coordinates)
    socket.on('worker:heartbeat', async (data) => {
      if (role !== 'worker') return;
      try {
        const { lat, lng } = data || {};
        const workerDoc = await User.findById(userId).select('isApproved verificationStatus overallStatus isBlocked isSuspended manualOffline isOnline availability').lean();
        if (!isWorkerApproved(workerDoc)) return;

        if (workerDoc.manualOffline) {
          // Keep offline if worker manually switched offline, only update lastSeenAt
          await User.findByIdAndUpdate(userId, { $set: { lastSeenAt: new Date() } }).catch(() => {});
          return;
        }

        const nextAvail = workerDoc.availability === 'busy' ? 'busy' : 'available';
        if (!workerDoc.isOnline) {
          await updateWorkerPresenceInDb(userId, {
            isOnline: true,
            availability: nextAvail,
            manualOffline: false,
            lat,
            lng,
          });
        } else {
          const patch = { lastSeenAt: new Date() };
          if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
            patch.lat = Number(lat);
            patch.lng = Number(lng);
            patch.locationUpdatedAt = new Date();
            patch.currentLocation = { type: 'Point', coordinates: [Number(lng), Number(lat)] };
            patch.locationPoint = { type: 'Point', coordinates: [Number(lng), Number(lat)] };
          }
          await User.findByIdAndUpdate(userId, { $set: patch }).catch(() => {});
        }
      } catch (err) {
        console.warn('worker:heartbeat error:', err.message);
      }
    });

    // Worker manual online/offline toggle via socket
    socket.on('worker-status-changed', async (data) => {
      if (role !== 'worker') return;
      try {
        const desiredOnline = Boolean(data?.isOnline);
        const workerDoc = await User.findById(userId).select('isApproved verificationStatus overallStatus isBlocked isSuspended').lean();
        if (desiredOnline && !isWorkerApproved(workerDoc)) {
          socket.emit('error', 'Worker must be approved by Admin before going online.');
          return;
        }
        await updateWorkerPresenceInDb(userId, {
          isOnline: desiredOnline,
          availability: desiredOnline ? (data?.availability === 'busy' ? 'busy' : 'available') : 'offline',
          manualOffline: !desiredOnline,
          lat: data?.lat,
          lng: data?.lng,
        });
      } catch (err) {
        console.warn('worker-status-changed error:', err.message);
      }
    });

    // Explicit worker offline signal (tab close / logout)
    socket.on('worker:offline', async () => {
      if (role !== 'worker') return;
      if (offlineTimers.has(userId)) {
        clearTimeout(offlineTimers.get(userId));
        offlineTimers.delete(userId);
      }
      await updateWorkerPresenceInDb(userId, {
        isOnline: false,
        availability: 'offline',
        manualOffline: false,
      });
    });

    // 3. Room-per-booking architecture with strict access control
    socket.on('join-booking-room', async ({ bookingId }) => {
      if (!bookingId) return;

      try {
        const booking = await Booking.findById(bookingId);
        if (!booking) {
          socket.emit('error', 'Booking not found');
          return;
        }

        // Verify userId matches customer or worker for this booking
        const isCustomer = booking.customer.toString() === socket.user.userId;
        const isWorker = booking.worker && booking.worker.toString() === socket.user.userId;

        if (!isCustomer && !isWorker) {
          socket.emit('error', 'Access denied to this booking room');
          return;
        }

        // Check requireApprovedWorker for worker joining live location tracking
        if (isWorker) {
          const workerDoc = await User.findById(socket.user.userId);
          const isApproved = workerDoc && (workerDoc.verificationStatus === 'approved' || workerDoc.verificationStatus === 'Verified' || workerDoc.overallStatus === 'approved');
          if (!isApproved) {
            socket.emit('error', 'Access denied: Worker KYC must be approved before joining live-location tracking.');
            return;
          }
        }

        // Verify status is Accepted, Confirmed, En Route, or Arrived
        const allowedStatuses = [
          'accepted',
          'en_route',
          'arrived',
          'Accepted',
          'Confirmed',
          'EnRoute',
          'Arrived',
        ];
        if (!allowedStatuses.includes(booking.status)) {
          socket.emit('error', 'Tracking not allowed for this booking status');
          return;
        }

        const room1 = `booking:${bookingId}`;
        const room2 = `booking-${bookingId}`;
        socket.join(room1);
        socket.join(room2);
        console.log(`📌 User ${socket.user.userId} joined room ${room1}`);
        
        // Disconnect/Reconnect handling: Send last known location immediately
        if (booking.tracking?.lastLat && booking.tracking?.lastLng) {
          socket.emit('worker-location', {
            latitude: booking.tracking.lastLat,
            longitude: booking.tracking.lastLng,
            timestamp: booking.tracking.lastUpdatedAt || new Date()
          });
        }
      } catch (err) {
        console.error('Error joining booking room:', err);
      }
    });

    // 4. Location update event (with 3-5 sec throttling & no full history bloat)
    const handleLocationUpdate = async (data) => {
      const { bookingId, latitude, longitude, timestamp } = data || {};
      if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) return;

      const throttleKey = bookingId || `worker:${userId}`;
      // Throttle: ignore if updated in the last 4 seconds
      const lastUpdate = locationThrottler.get(throttleKey);
      const now = Date.now();
      if (lastUpdate && (now - lastUpdate < 4000)) {
        return; // drop update
      }
      locationThrottler.set(throttleKey, now);

      // Always keep worker's live position & lastSeenAt updated if emitted by a worker
      if (role === 'worker' && mongoose.connection.readyState === 1) {
        User.findByIdAndUpdate(userId, {
          $set: {
            lat: Number(latitude),
            lng: Number(longitude),
            locationUpdatedAt: new Date(),
            lastSeenAt: new Date(),
            currentLocation: { type: 'Point', coordinates: [Number(longitude), Number(latitude)] },
            locationPoint: { type: 'Point', coordinates: [Number(longitude), Number(latitude)] },
          },
        }).catch(() => {});
      }

      if (!bookingId) return;

      try {
        const booking = await Booking.findById(bookingId).populate('customer', 'lat lng locationPoint address');
        if (!booking) return;

        // Ensure ONLY the assigned worker is emitting this
        if (booking.worker?.toString() !== socket.user.userId) {
          return; // unauthorized emit
        }

        const safePayload = {
          latitude: Number(latitude),
          longitude: Number(longitude),
          timestamp: timestamp || new Date().toISOString()
        };

        // Broadcast to the room (Customer receives this)
        io.to(`booking:${bookingId}`).emit('worker-location', safePayload);
        io.to(`booking:${bookingId}`).emit('worker:location-update', safePayload);
        io.to(`booking-${bookingId}`).emit('worker-location', safePayload);
        io.to(`booking-${bookingId}`).emit('worker:location-update', safePayload);

        // Update booking lastKnownLocation (no historical bloat)
        booking.tracking = {
          ...booking.tracking,
          isActive: booking.status === 'EnRoute',
          lastLat: safePayload.latitude,
          lastLng: safePayload.longitude,
          lastUpdatedAt: safePayload.timestamp
        };
        
        // 5. Calculate distance and auto-prompt "Mark as Arrived"
        if (booking.status === 'EnRoute' && booking.customer?.locationPoint?.coordinates) {
          const custLng = booking.customer.locationPoint.coordinates[0];
          const custLat = booking.customer.locationPoint.coordinates[1];
          const distanceMeters = getDistanceFromLatLonInMeters(safePayload.latitude, safePayload.longitude, custLat, custLng);

          if (distanceMeters <= 100) {
            // Suggest to worker (who emitted the location)
            socket.emit('suggest-arrived', { distanceMeters });
          }
        }

        await booking.save();
      } catch (err) {
        console.error('Error in location-update:', err.message);
      }
    };

    socket.on('location-update', handleLocationUpdate);
    socket.on('worker:location-update', handleLocationUpdate);


    socket.on('disconnect', () => {
      console.log(`🔌 Socket disconnected: ${socket.id}`);
      // 7. Booking tracking state remains in DB; monitor worker online/offline presence with grace period
      if (role === 'worker') {
        const activeSet = onlineWorkerSockets.get(userId);
        if (activeSet) {
          activeSet.delete(socket.id);
          if (activeSet.size === 0) {
            onlineWorkerSockets.delete(userId);
            if (offlineTimers.has(userId)) {
              clearTimeout(offlineTimers.get(userId));
            }
            const timer = setTimeout(async () => {
              offlineTimers.delete(userId);
              const currentSet = onlineWorkerSockets.get(userId);
              if (!currentSet || currentSet.size === 0) {
                await updateWorkerPresenceInDb(userId, {
                  isOnline: false,
                  availability: 'offline',
                  manualOffline: false,
                });
              }
            }, 12000);
            offlineTimers.set(userId, timer);
          }
        }
      }
    });

    // Note: Kept standard WebRTC calls for Voice/Video below (unchanged, just migrated auth)
    socket.on('call-initiate', (data) => {
      const { receiverId } = data || {};
      if (!receiverId) return;
      io.to(`user-${receiverId}`).emit('incoming-call', { ...data, callerId: socket.user.userId });
    });
    socket.on('sdp-offer', (data) => io.to(`user-${data.targetId}`).emit('sdp-offer-received', { ...data, callerId: socket.user.userId }));
    socket.on('call-accepted', (data) => io.to(`user-${data.callerId}`).emit('call-answered', data));
    socket.on('ice-candidate', (data) => io.to(`user-${data.targetId}`).emit('ice-candidate-received', { ...data, senderId: socket.user.userId }));
    socket.on('reject-call', (data) => io.to(`user-${data.targetId}`).emit('call-rejected', data));
    socket.on('end-call', (data) => io.to(`user-${data.targetId}`).emit('call-ended', { message: 'Call ended' }));
  });
}

module.exports = initLocationSocket;
