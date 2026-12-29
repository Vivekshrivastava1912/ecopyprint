import 'dotenv/config';
import mongoose from 'mongoose';

let cachedPromise = null;

export const connectDB = async () => {
  if (mongoose.connection.readyState >= 1) {
    return mongoose.connection;
  }

  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is missing in server/.env. Configure it to point to the shared Ecopy MongoDB database.');
  }

  if (!cachedPromise) {
    cachedPromise = mongoose
      .connect(process.env.MONGO_URI, {
        dbName: 'ecopy',
        serverSelectionTimeoutMS: 10000,
        maxPoolSize: 10,
        family: 4
      })
      .then((conn) => {
        console.log(`[ecopyprint] MongoDB connected: ${conn.connection.host} (db: ecopy)`);
        return conn;
      })
      .catch((err) => {
        cachedPromise = null;
        console.error('[ecopyprint] MongoDB connection error:', err.message);
        throw err;
      });
  }

  return cachedPromise;
};
