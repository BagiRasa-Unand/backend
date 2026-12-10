const express = require('express');
const router = express.Router();
const klaimController = require('./klaim.controller');
const { verifyToken, requireRole } = require('../../middlewares/auth.middleware');

/**
 * Modul B: Permintaan & Klaim Makanan (Anti Race-Condition + FIFO Queue + Keputusan Pendonor)
 * Penanggung Jawab (PIC): Larisa Alifia (2411523026)
 */

// Route Klaim oleh Penerima / Pengguna
// Hanya peran Penerima (mahasiswa) yang boleh mengklaim; donatur tidak.
router.post('/', verifyToken, requireRole('PENERIMA', 'ADMIN'), klaimController.createClaim);
router.get('/my-claims', verifyToken, klaimController.getMyClaims);
// Static paths must come before '/:id', or '/incoming' is read as an id.
router.get('/incoming', verifyToken, requireRole('DONATUR', 'ADMIN'), klaimController.getIncomingClaims);
router.get('/:id', verifyToken, klaimController.getById);
router.patch('/:id/cancel', verifyToken, klaimController.cancelClaim);

// Route Keputusan Donatur (Terima / Tolak klaim masuk)
router.patch('/:id/decision', verifyToken, requireRole('DONATUR', 'ADMIN'), klaimController.decisionClaim);

// Route Donatur & Relawan
router.post('/verify', verifyToken, requireRole('DONATUR', 'RELAWAN', 'ADMIN'), klaimController.verifyPickup);

module.exports = router;
