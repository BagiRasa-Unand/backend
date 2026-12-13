const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');


const notFound = require('./middlewares/notFound.middleware');
const errorHandler = require('./middlewares/error.middleware');


const authRoutes = require('./modules/auth/auth.routes');
const lokasiRoutes = require('./modules/lokasi/lokasi.routes');
const donasiRoutes = require('./modules/donasi/donasi.routes');
const klaimRoutes = require('./modules/klaim/klaim.routes');
const notifikasiRoutes = require('./modules/notifikasi/notifikasi.routes');

const app = express();
app.set('trust proxy', 1);


app.use(helmet({
  crossOriginResourcePolicy: false, 
}));
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));


const uploadsRoot = process.env.VERCEL
  ? path.join('/tmp', 'uploads')
  : path.resolve(__dirname, '../uploads');
app.use('/uploads', express.static(uploadsRoot));


app.get('/', (req, res) => {
  res.json({
    name: 'BagiRasa Backend API',
    version: '1.1.0',
    status: 'ONLINE',
    description: 'REST API Service untuk Penyelamatan Makanan (Food Rescue)',
    docs: '/api/v1',
  });
});

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});


app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/locations', lokasiRoutes);
app.use('/api/v1/donations', donasiRoutes);
app.use('/api/v1/claims', klaimRoutes);
app.use('/api/v1/notifications', notifikasiRoutes);


app.use(notFound);
app.use(errorHandler);

module.exports = app;

