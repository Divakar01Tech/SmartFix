const express = require('express');
const router = express.Router();
const { getWorkers, getWorkerById, createWorker, deleteWorker, getWorkerScorecard, getWorkerInsights } = require('../controllers/workerController');
const {
  getWorkerMe,
  uploadKyc,
  toggleAvailability,
  workerHeartbeat,
  getEarnings,
} = require('../controllers/workerAuthController');
const {
  startWorkerInterview,
  submitWorkerAnswer,
} = require('../controllers/workerInterviewController');
const { protect, requireWorker, requireApprovedWorker } = require('../middleware/authMiddleware');
const { handleKycUpload } = require('../middleware/kycUploadMiddleware');

// Worker self-profile (Pending or Approved)
router.get('/me', protect, requireWorker, getWorkerMe);

// Worker KYC re-upload / upload (Pending or Rejected)
router.post('/kyc/upload', protect, requireWorker, handleKycUpload, uploadKyc);

// Worker AI skill verification interview
router.post('/interview/start', startWorkerInterview);
router.post('/interview/answer', submitWorkerAnswer);

// Guarded by requireApprovedWorker (re-reads from DB, blocks pending/rejected)
router.patch('/availability', protect, requireApprovedWorker, toggleAvailability);
router.post('/heartbeat', protect, requireWorker, workerHeartbeat);
router.get('/earnings', protect, requireApprovedWorker, getEarnings);
router.get('/insights', protect, requireWorker, getWorkerInsights);

// Prompt 10: Worker Upskilling Coach & Academy
const { getWorkerPlan, submitQuiz } = require('../controllers/upskillingController');
router.get('/upskill/plan', protect, requireWorker, getWorkerPlan);
router.post('/upskill/quiz-submit', protect, requireWorker, submitQuiz);

// Legacy and public worker routes
router.get('/', getWorkers);
router.get('/scorecard', protect, getWorkerScorecard);
router.post('/', createWorker); // Disabled handler returning 403
router.get('/:id', getWorkerById);
router.delete('/:id', deleteWorker);

module.exports = router;
