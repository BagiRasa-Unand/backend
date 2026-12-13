const crypto = require('crypto');

   
                                                                          
   
function generateClaimCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; 
  let randomPart = '';
  for (let i = 0; i < 4; i++) {
    const randomIndex = crypto.randomInt(0, chars.length);
    randomPart += chars[randomIndex];
  }
  return `BGR-${randomPart}`;
}

   
                                                                            
   
function generateQRPayload({ claimId, claimCode, donationId, recipientId }) {
  const payload = {
    app: 'BagiRasa',
    cid: claimId,
    code: claimCode,
    did: donationId,
    uid: recipientId,
    t: Date.now(),
  };
  return JSON.stringify(payload);
}

module.exports = {
  generateClaimCode,
  generateQRPayload,
};

