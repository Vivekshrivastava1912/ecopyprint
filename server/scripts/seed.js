import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import Kiosk from '../models/Kiosk.js';
import { generateAgentKey } from '../utils/stats.js';

const run = async () => {
  await connectDB();

  // Ensure every existing kiosk has an agentKey for local PC agent pairing
  const kiosks = await Kiosk.find();
  for (const k of kiosks) {
    if (!k.agentKey) {
      k.agentKey = generateAgentKey();
      await k.save();
      console.log(`[seed] Generated agentKey for kiosk ${k.kioskId}`);
    }
  }

  // Create default Super Admin if not present
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@ecopy.io').toLowerCase().trim();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'ChangeMeAdmin@123';
  const adminName = process.env.SEED_ADMIN_NAME || 'Super Admin';

  let admin = await User.findOne({ email: adminEmail });
  if (!admin) {
    admin = await User.create({
      name: adminName,
      email: adminEmail,
      passwordHash: await bcrypt.hash(adminPassword, 10),
      role: 'SUPER_ADMIN',
      kioskId: null,
      isActive: true
    });
    console.log(`[seed] Created SUPER_ADMIN -> ${adminEmail}`);
  } else {
    console.log(`[seed] SUPER_ADMIN already exists -> ${adminEmail}`);
  }

  // Create one starter SHOP_OWNER for EX-01 if EX-01 exists
  const ex01 = await Kiosk.findOne({ kioskId: 'EX-01' });
  if (ex01) {
    const ownerEmail = 'ex01@ecopy.io';
    const ownerPassword = process.env.SEED_OWNER_PASSWORD || 'ChangeMeShop@123';
    const existingOwner = await User.findOne({ email: ownerEmail });
    if (!existingOwner) {
      await User.create({
        name: 'EX-01 Shop Owner',
        email: ownerEmail,
        passwordHash: await bcrypt.hash(ownerPassword, 10),
        role: 'SHOP_OWNER',
        kioskId: 'EX-01',
        isActive: true
      });
      console.log(`[seed] Created SHOP_OWNER -> ${ownerEmail} (kioskId: EX-01)`);
    } else {
      console.log(`[seed] SHOP_OWNER already exists -> ${ownerEmail}`);
    }
  }

  console.log('[seed] Done! Change default passwords immediately after first login.');
  await mongoose.disconnect();
};

run().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
