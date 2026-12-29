import mongoose from 'mongoose';

/**
 * Shared `kiosks` collection with Ecapy web app.
 * Extra fields track live Desktop Print Agent connection status.
 */
const kioskSchema = new mongoose.Schema(
  {
    kioskId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    location: { type: String, required: true },
    coordinates: {
      lat: { type: Number, default: 22.7196 },
      lng: { type: Number, default: 75.8577 }
    },
    status: {
      type: String,
      enum: ['ONLINE', 'OFFLINE', 'LOW_PAPER', 'OUT_OF_PAPER', 'JAMMED'],
      default: 'ONLINE'
    },
    supportsColor: { type: Boolean, default: true },
    paperLevelPercent: { type: Number, default: 95 },
    tonerLevelPercent: { type: Number, default: 85 },
    distanceMeters: { type: Number, default: 25 },
    queueCount: { type: Number, default: 0 },
    pricing: {
      bwPerPage: { type: Number, default: 2.0 },
      colorPerPage: { type: Number, default: 10.0 }
    },
    // Print Agent Connection & Auto-Print fields (ecopyprint)
    autoPrintEnabled: { type: Boolean, default: true },
    agentKey: { type: String, default: '' }, // Per-kiosk shared secret for local PC agent
    agentStatus: {
      type: String,
      enum: ['CONNECTED', 'DISCONNECTED'],
      default: 'DISCONNECTED'
    },
    // Separate Connection Routing: USB CABLE vs WI-FI (controlled live from Dashboard!)
    connectionMode: {
      type: String,
      enum: ['CABLE', 'WIFI'],
      default: 'CABLE'
    },
    cableTarget: {
      type: String,
      enum: ['PHONE', 'PRINTER'],
      default: 'PHONE'
    },
    usbPrinterName: { type: String, default: '' },
    wifiPrinterIp: { type: String, default: '' },
    wifiPrinterPort: { type: Number, default: 9100 },
    wifiPrinterName: { type: String, default: '' },
    // Unified ERP-style Device Connector (selected directly from Dashboard!)
    connectedDevice: {
      type: {
        type: String,
        enum: ['NONE', 'PHONE', 'PRINTER', 'WIFI'],
        default: 'NONE'
      },
      name: { type: String, default: '' },
      id: { type: String, default: '' },
      ip: { type: String, default: '' },
      port: { type: Number, default: 9100 },
      connectedAt: { type: Date }
    },
    agentPrinterName: { type: String, default: '' },
    agentId: { type: String, default: '' },
    agentVersion: { type: String, default: '' },
    lastHeartbeatAt: { type: Date }
  },
  { timestamps: true }
);

export default mongoose.models.Kiosk || mongoose.model('Kiosk', kioskSchema);
