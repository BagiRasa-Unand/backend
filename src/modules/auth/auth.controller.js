const authService = require('./auth.service');
const { sendSuccess, sendError } = require('../../utils/response.util');

class AuthController {
  async checkEmail(req, res, next) {
    try {
      const email = req.query.email;
      if (!email) {
        return sendError(res, {
          statusCode: 400,
          message: 'Parameter email wajib diisi.',
        });
      }
      const data = await authService.checkEmail(email);
      return sendSuccess(res, {
        statusCode: 200,
        message: data.exists ? 'Email sudah terdaftar.' : 'Email tersedia.',
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  async register(req, res, next) {
    try {
      const { email, password, fullName, phone, role, roles } = req.body;
      if (!email || !password || !fullName) {
        return sendError(res, {
          statusCode: 400,
          message: 'Email, password, dan nama lengkap wajib diisi.',
        });
      }

      const result = await authService.register({ email, password, fullName, phone, role, roles });
      return sendSuccess(res, {
        statusCode: 201,
        message: 'Registrasi akun berhasil.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async login(req, res, next) {
    try {
      const { email, password, role } = req.body;
      if (!email || !password) {
        return sendError(res, {
          statusCode: 400,
          message: 'Email dan password wajib diisi.',
        });
      }

      const result = await authService.login({ email, password, role });
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Login berhasil.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async refreshToken(req, res, next) {
    try {
      const { refreshToken } = req.body;
      const result = await authService.refreshToken(refreshToken);
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Token berhasil diperbarui.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async registerDeviceToken(req, res, next) {
    try {
      const { fcmToken, platform } = req.body;
      const result = await authService.registerDeviceToken(req.user.id, { fcmToken, platform });
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Token perangkat FCM berhasil didaftarkan.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async switchRole(req, res, next) {
    try {
      const result = await authService.switchRole(req.user.id, req.body.role);
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Berhasil pindah akun.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async getProfile(req, res, next) {
    try {
      const user = await authService.getProfile(req.user.id);
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Data profil berhasil diambil.',
        // role = peran aktif sesi ini (dari token), roles = semua peran.
        data: { ...user, role: req.user.role || user.role },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new AuthController();

