const express = require('express');
const router = express.Router();
const klaimController = require('./klaim.controller');
const { verifyToken, requireRole } = require('../../middlewares/auth.middleware');

   
                                                                                              
                                                     
   



router.post('/', verifyToken, requireRole('PENERIMA', 'ADMIN'), klaimController.createClaim);
router.get('/my-claims', verifyToken, klaimController.getMyClaims);

router.get('/incoming', verifyToken, requireRole('DONATUR', 'ADMIN'), klaimController.getIncomingClaims);
router.get('/:id', verifyToken, klaimController.getById);
router.patch('/:id/cancel', verifyToken, klaimController.cancelClaim);


router.patch('/:id/decision', verifyToken, requireRole('DONATUR', 'ADMIN'), klaimController.decisionClaim);


router.post('/verify', verifyToken, requireRole('DONATUR', 'RELAWAN', 'ADMIN'), klaimController.verifyPickup);

module.exports = router;
