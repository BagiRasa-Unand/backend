const bcrypt = require('bcryptjs');
const db = require('../../config/database');
const { generateAccessToken, generateRefreshToken, verifyRefreshToken } = require('../../utils/jwt.util');

const SELF_SERVICE_ROLES = ['PENERIMA', 'DONATUR'];
const USER_COLUMNS = 'id, email, full_name, phone, role, roles, avatar_url, created_at';

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/** Peran aktif dipakai di token; `roles` berisi semua peran milik pengguna. */
function issueTokens(user, activeRole) {
  const payload = {
    id: user.id,
    email: user.email,
    role: activeRole,
    roles: user.roles,
    fullName: user.full_name,
  };
  return {
    user: { ...user, role: activeRole },
    accessToken: generateAccessToken(payload),
    refreshToken: generateRefreshToken(payload),
  };
}

/** Peran yang diminta jika dimiliki; selain itu peran utama. */
function pickRole(user, requested) {
  if (requested && user.roles.includes(requested)) return requested;
  return user.roles.includes(user.role) ? user.role : user.roles[0];
}

class AuthService {
  /**
   * `roles` boleh berisi satu atau dua peran (PENERIMA dan/atau DONATUR).
   * `role` tunggal tetap diterima untuk klien lama.
   */
  async register({ email, password, fullName, phone, role, roles }) {
    // Email disimpan huruf kecil agar login tidak peka huruf besar/kecil
    email = String(email).trim().toLowerCase();

    let wanted = Array.isArray(roles) && roles.length > 0 ? roles : [role || 'PENERIMA'];
    wanted = [...new Set(wanted.map((r) => String(r).toUpperCase()))];

    // Hanya PENERIMA dan DONATUR yang boleh mendaftar sendiri
    if (!wanted.every((r) => SELF_SERVICE_ROLES.includes(r))) {
      throw httpError('Peran pendaftaran tidak valid.', 400);
    }

    // Validasi email unik
    const existing = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (existing.rows.length > 0) {
      throw httpError('Email sudah terdaftar. Silakan gunakan email lain atau login.', 409);
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const result = await db.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role, roles)
       VALUES ($1, $2, $3, $4, $5, $6::user_role_enum[])
       RETURNING ${USER_COLUMNS}`,
      [email, passwordHash, fullName, phone, wanted[0], wanted]
    );

    const user = result.rows[0];
    return issueTokens(user, pickRole(user));
  }

  /** `role` opsional: peran yang dipilih saat login (untuk akun dua peran). */
  async login({ email, password, role }) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS}, password_hash, is_active FROM users WHERE LOWER(email) = $1`,
      [String(email).trim().toLowerCase()]
    );

    if (result.rows.length === 0) {
      throw httpError('Email atau password tidak valid.', 401);
    }

    const user = result.rows[0];

    if (!user.is_active) {
      throw httpError('Akun dinonaktifkan. Silakan hubungi administrator.', 403);
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      throw httpError('Email atau password tidak valid.', 401);
    }

    if (role && !user.roles.includes(role)) {
      throw httpError('Akun ini tidak memiliki peran tersebut.', 403);
    }

    delete user.password_hash;
    delete user.is_active;
    return issueTokens(user, pickRole(user, role));
  }

  /** Pindah akun: token baru dengan peran lain milik pengguna yang sama. */
  async switchRole(userId, role) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS}, is_active FROM users WHERE id = $1`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || !user.is_active) {
      throw httpError('Pengguna tidak valid atau tidak aktif.', 401);
    }
    if (!role || !user.roles.includes(role)) {
      throw httpError('Akun ini tidak memiliki peran tersebut.', 403);
    }
    delete user.is_active;
    return issueTokens(user, role);
  }

  async refreshToken(refreshToken) {
    if (!refreshToken) {
      throw httpError('Refresh token diperlukan.', 400);
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch (err) {
      throw httpError('Refresh token kadaluwarsa atau tidak valid.', 401);
    }

    const userRes = await db.query(
      `SELECT ${USER_COLUMNS}, is_active FROM users WHERE id = $1`,
      [decoded.id]
    );
    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      throw httpError('Pengguna tidak valid atau tidak aktif.', 401);
    }

    // Pertahankan peran aktif sesi ini selama masih dimiliki.
    const { accessToken } = issueTokens(user, pickRole(user, decoded.role));
    return { accessToken };
  }

  async registerDeviceToken(userId, { fcmToken, platform = 'android' }) {
    if (!fcmToken) {
      const error = new Error('fcmToken wajib disertakan.');
      error.statusCode = 400;
      throw error;
    }

    await db.query(
      `INSERT INTO user_devices (user_id, fcm_token, device_platform, last_active_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (fcm_token)
       DO UPDATE SET
         user_id = EXCLUDED.user_id,
         device_platform = EXCLUDED.device_platform,
         last_active_at = CURRENT_TIMESTAMP`,
      [userId, fcmToken, platform]
    );

    return { success: true };
  }

  async getProfile(userId) {
    const result = await db.query(
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      const error = new Error('Pengguna tidak ditemukan.');
      error.statusCode = 404;
      throw error;
    }

    return result.rows[0];
  }
}

module.exports = new AuthService();

