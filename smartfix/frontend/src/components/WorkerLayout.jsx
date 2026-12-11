import { useEffect } from 'react';
import WorkerNavbar from './WorkerNavbar';
import { useAuth } from '../context/AuthContext';
import { apiService, getApiBase } from '../services/api';
import socket, { reconnectSocketForRole } from '../services/socket';

export default function WorkerLayout({ children }) {
  const { workerUser, workerToken, updateWorkerState } = useAuth();
  const workerId = workerUser?._id || workerUser?.id;

  // Global Worker Online/Offline Presence Monitor across all /worker/* routes
  useEffect(() => {
    if (!workerToken || !workerId) return;

    // Ensure Socket.IO is authenticated with worker token
    if (!socket.connected) {
      reconnectSocketForRole('worker');
    }

    const sendHeartbeat = () => {
      if (socket && socket.connected) {
        socket.emit('worker:heartbeat', {});
      }
      apiService.workerSendHeartbeat({}, workerToken).then((res) => {
        if (res && typeof res.isOnline === 'boolean') {
          updateWorkerState({
            isOnline: res.isOnline,
            isAvailable: res.isAvailable,
            availability: res.availability,
            availabilityStatus: res.isOnline ? (res.availability === 'busy' ? 'Busy' : 'Available') : 'Offline',
          });
        }
      }).catch(() => {});
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 20000);

    const handleWorkerOnlineUpdate = (payload) => {
      if (!payload?.workerId || String(payload.workerId) !== String(workerId)) return;
      updateWorkerState({
        isOnline: Boolean(payload.isOnline),
        isAvailable: payload.isAvailable ?? Boolean(payload.isOnline),
        availability: payload.availability || (payload.isOnline ? 'available' : 'offline'),
        availabilityStatus: payload.availabilityStatus || (payload.isOnline ? 'Available' : 'Offline'),
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!socket.connected) {
          reconnectSocketForRole('worker');
        }
        sendHeartbeat();
      }
    };

    const notifyOfflineOnExit = () => {
      if (socket && socket.connected) {
        socket.emit('worker:offline');
      }
      try {
        fetch(`${getApiBase()}/worker/heartbeat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${workerToken}`,
          },
          body: JSON.stringify({ offline: true }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // Ignore network errors during tab teardown
      }
    };

    const handlePageHide = (e) => {
      if (!e.persisted) {
        notifyOfflineOnExit();
      }
    };

    socket.on('worker-online-update', handleWorkerOnlineUpdate);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', notifyOfflineOnExit);

    return () => {
      clearInterval(interval);
      socket.off('worker-online-update', handleWorkerOnlineUpdate);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', notifyOfflineOnExit);
    };
  }, [workerToken, workerId, updateWorkerState]);

  return (
    <div className="worker-portal-layout d-flex flex-column min-vh-100" style={{ background: '#0b1120', color: '#f8fafc' }}>
      <WorkerNavbar />
      <main className="flex-grow-1">
        {children}
      </main>
      <footer className="py-4 border-top border-secondary text-center text-muted small" style={{ background: '#0f172a' }}>
        <div className="container">
          <p className="mb-0 text-secondary">© {new Date().getFullYear()} SmartFix Partner Network — Tamil Nadu</p>
        </div>
      </footer>
    </div>
  );
}
