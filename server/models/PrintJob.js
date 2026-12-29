import mongoose from 'mongoose';

/**
 * Shared `printjobs` collection with Ecapy web app.
 * Keep field names identical so both apps read/update seamlessly.
 */
const printJobSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, unique: true },
    kioskId: { type: String, default: 'EX-01', index: true },
    sourceType: {
      type: String,
      enum: ['upload', 'camera'],
      default: 'upload'
    },
    fileName: { type: String, required: true },
    fileSizeMB: { type: Number, default: 0 },
    fileType: { type: String, default: 'pdf' },
    totalPages: { type: Number, default: 1 },
    pageRange: { type: String, default: 'All' },
    pagesToPrintCount: { type: Number, default: 1 },
    isColor: { type: Boolean, default: false },
    rotation: { type: Number, default: 0 },
    filterMode: { type: String, default: 'normal' },
    fitMode: { type: String, default: 'fit' },
    brightness: { type: Number, default: 100 },
    contrast: { type: Number, default: 100 },
    watermarkText: { type: String, default: '' },
    isDuplex: { type: Boolean, default: false },
    copies: { type: Number, default: 1 },
    totalCost: { type: Number, required: true },
    status: {
      type: String,
      enum: [
        'QUEUED',
        'PROCESSING',
        'PRINTING',
        'COMPLETED',
        'COLLECTED_PURGED',
        'TIMEOUT_PURGED',
        'FAILED_TEST_CASE',
        'FAILED_PAPER_JAM',
        'SHREDDED_DELETED'
      ],
      default: 'QUEUED',
      index: true
    },
    queuePosition: { type: Number, default: 1 },
    agentId: { type: String, default: '' },
    lockedAt: { type: Date },
    printedAt: { type: Date },
    failureReason: { type: String, default: '' },
    ticketId: { type: String, default: '' },
    paymentStatus: {
      type: String,
      enum: ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED'],
      default: 'SUCCESS'
    },
    paymentMethod: { type: String, default: 'UPI' },
    transactionId: { type: String },
    storageProvider: {
      type: String,
      enum: ['cloudinary', 's3'],
      default: 'cloudinary'
    },
    storageKey: { type: String, default: '' },
    storageKeys: [{ type: String }],
    storageUrl: { type: String, default: '' },
    storageUrls: [{ type: String }],
    cloudinaryUrl: { type: String, default: '' },
    cloudinaryPublicId: { type: String, default: '' },
    cloudinaryPublicIds: [{ type: String }],
    cloudinaryResourceType: { type: String, default: 'image' },
    isFilePurged: { type: Boolean, default: false },
    purgedAt: { type: Date },
    feedbackStatus: {
      type: String,
      enum: ['PENDING', 'CONFIRMED_RECEIVED', 'NOT_RECEIVED', 'TIMEOUT_NO_ACTION'],
      default: 'PENDING'
    },
    filePreviewData: { type: String, default: '' },
    shreddedAt: { type: Date }
  },
  { timestamps: true }
);

printJobSchema.index({ kioskId: 1, status: 1, createdAt: 1 });

export default mongoose.models.PrintJob || mongoose.model('PrintJob', printJobSchema);
