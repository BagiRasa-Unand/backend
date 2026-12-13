const db = require('../../config/database');
const fcmService = require('./fcm.service');

class NotifikasiService {
  async createNotification(userId, { title, body, metadata = {} }) {
    
    const sql = `
      INSERT INTO notifications (user_id, title, body, metadata)
      VALUES ($1, $2, $3, $4)
      RETURNING id, user_id, title, body, metadata, is_read, created_at
    `;

    const res = await db.query(sql, [userId, title, body, JSON.stringify(metadata)]);
    const notification = res.rows[0];

    
    const devicesRes = await db.query(
      'SELECT fcm_token FROM user_devices WHERE user_id = $1',
      [userId]
    );

    const tokens = devicesRes.rows.map((r) => r.fcm_token);
    if (tokens.length > 0) {
      await fcmService.sendMulticastNotification(tokens, {
        title,
        body,
        data: {
          notificationId: notification.id,
          ...metadata,
        },
      });
    }

    return notification;
  }

  async broadcastNewDonation(donation) {
    const title = '🍲 Makanan Baru Tersedia!';
    const body = `Ada donasi baru "${donation.name}" di ${donation.pickupPointName}. Buruan ambil sebelum kehabisan!`;

    const metadata = { type: 'NEW_DONATION', donationId: donation.id };

    
    
    await db.query(
      `INSERT INTO notifications (user_id, title, body, metadata)
       SELECT u.id, $1, $2, $3
       FROM users u
       WHERE 'PENERIMA' = ANY(u.roles) AND u.is_active = TRUE AND u.id <> $4`,
      [title, body, JSON.stringify(metadata), donation.donorId]
    );

    
    const recipientsRes = await db.query(
      `SELECT ud.fcm_token
       FROM user_devices ud
       JOIN users u ON ud.user_id = u.id
       WHERE 'PENERIMA' = ANY(u.roles) AND u.is_active = TRUE AND u.id <> $1
       LIMIT 500`,
      [donation.donorId]
    );

    const tokens = recipientsRes.rows.map((r) => r.fcm_token);
    if (tokens.length > 0) {
      await fcmService.sendMulticastNotification(tokens, {
        title,
        body,
        data: {
          type: 'NEW_DONATION',
          donationId: donation.id,
        },
      });
    }
  }

  async notifyClaimStatus({ claimId, recipientId, donorId, status, notes, claimCode }) {
    let title = 'Status Klaim Diperbarui';
    let body = `Status klaim Anda sekarang: ${status}`;

    if (status === 'MENUNGGU_PENGAMBILAN') {
      title = '🎉 Klaim Disetujui!';
      body = `Klaim Anda telah disetujui. Tunjukkan kode ${claimCode} saat pengambilan makanan.`;
    } else if (status === 'PROMOTED') {
      title = '🎉 Klaimmu Maju dari Antrean!';
      body = `Kuota makanan kini tersedia untuk Anda! Ambil sebelum batas waktu berakhir (Kode: ${claimCode}).`;
    } else if (status === 'ANTRE') {
      title = '⏳ Masuk Antrean Klaim (FIFO)';
      body = 'Permintaan Anda masuk antrean karena stok porsi sedang dipesan pengguna lain.';
    } else if (status === 'DITOLAK') {
      title = '❌ Klaim Ditolak Pendonor';
      body = notes ? `Klaim ditolak: ${notes}` : 'Mohon maaf, permintaan klaim Anda ditolak oleh pendonor.';
    } else if (status === 'SELESAI') {
      title = '✅ Penyerahan Selesai';
      body = 'Terima kasih telah menyelamatkan makanan hari ini bersama BagiRasa!';
    } else if (status === 'BATAL_KEDALUWARSA') {
      title = '⌛ Waktu Klaim Hangus';
      body = 'Batas waktu pengambilan telah habis. Makanan telah dikembalikan ke donasi.';
    } else if (status === 'DIBATALKAN_PENGGUNA') {
      title = '❌ Klaim Dibatalkan';
      body = notes ? `Klaim dibatalkan: ${notes}` : 'Klaim Anda telah berhasil dibatalkan.';
    }

    await this.createNotification(recipientId, {
      title,
      body,
      metadata: {
        type: 'CLAIM_STATUS_UPDATE',
        claimId,
        status,
        claimCode,
      },
    });
  }

  async ensurePickupReminders(userId) {
    const dueRes = await db.query(
      `SELECT
         c.id AS claim_id,
         c.claim_code,
         c.donation_id,
         d.title AS food_name,
         p.name AS pickup_point_name,
         GREATEST(1, CEIL(EXTRACT(EPOCH FROM (d.expires_at - NOW())) / 60))::int AS minutes_left
       FROM claims c
       JOIN donations d ON c.donation_id = d.id
       JOIN pickup_points p ON d.pickup_point_id = p.id
       WHERE c.recipient_id = $1
         AND c.status = 'MENUNGGU_PENGAMBILAN'
         AND d.expires_at > NOW()
         AND d.expires_at <= NOW() + INTERVAL '30 MINUTES'
         AND NOT EXISTS (
           SELECT 1
           FROM notifications n
           WHERE n.user_id = $1
             AND n.metadata->>'type' = 'PICKUP_REMINDER_30M'
             AND n.metadata->>'claimId' = c.id::text
         )`,
      [userId]
    );

    for (const row of dueRes.rows) {
      await this.createNotification(userId, {
        title: '⏰ Segera Ambil Makananmu!',
        body: `Batas pengambilan "${row.food_name}" tinggal ${row.minutes_left} menit lagi di ${row.pickup_point_name} (Kode: ${row.claim_code}).`,
        metadata: {
          type: 'PICKUP_REMINDER_30M',
          claimId: row.claim_id,
          donationId: row.donation_id,
          claimCode: row.claim_code,
        },
      });
    }
  }

  async getUserNotifications(userId, { limit = 30 } = {}) {
    await this.ensurePickupReminders(userId).catch((e) => {
      console.warn('⚠️ Gagal memeriksa pengingat pengambilan:', e.message);
    });

    const sql = `
      SELECT id, title, body, metadata, is_read AS "isRead", created_at AS "createdAt"
      FROM notifications
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2
    `;

    const res = await db.query(sql, [userId, limit]);
    return res.rows;
  }

  async markAsRead(userId, notificationId) {
    const sql = `
      UPDATE notifications
      SET is_read = TRUE
      WHERE id = $1 AND user_id = $2
      RETURNING id, is_read AS "isRead"
    `;

    const res = await db.query(sql, [notificationId, userId]);
    if (res.rows.length === 0) {
      const error = new Error('Notifikasi tidak ditemukan.');
      error.statusCode = 404;
      throw error;
    }

    return res.rows[0];
  }
}

module.exports = new NotifikasiService();

