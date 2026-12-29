import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['SUPER_ADMIN', 'SHOP_OWNER'],
      required: true,
      default: 'SHOP_OWNER'
    },
    // Required for SHOP_OWNER — links this user to their exact kiosk/shop
    kioskId: { type: String, default: null, index: true },
    phone: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date }
  },
  { timestamps: true }
);

export default mongoose.models.User || mongoose.model('User', userSchema);
