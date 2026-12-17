import mongoose from 'mongoose';

const { Schema } = mongoose;

export const REPO_ROLES = Object.freeze([
  'owner',
  'administrator',
  'maintainer',
  'contributor',
  'viewer'
]);

const repositorySchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    ownerUsername: { type: String, required: true, lowercase: true, trim: true },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 100,
      match: /^[A-Za-z0-9._-]+$/
    },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    description: { type: String, default: '', maxlength: 500 },
    visibility: {
      type: String,
      enum: ['public', 'private'],
      default: 'public',
      index: true
    },
    archived: { type: Boolean, default: false },
    defaultBranch: { type: String, default: 'main' },
    protectedBranches: { type: [String], default: ['main'] },
    topics: { type: [String], default: [] },
    starredBy: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    bookmarkedBy: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    storageBytes: { type: Number, default: 0 },
    objectCount: { type: Number, default: 0 }
  },
  { timestamps: true, collection: 'Repositories' }
);

repositorySchema.index({ ownerUsername: 1, slug: 1 }, { unique: true });

const repositoryMemberSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: {
      type: String,
      enum: REPO_ROLES,
      required: true
    },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true, collection: 'RepositoryMembers' }
);

repositoryMemberSchema.index({ repositoryId: 1, userId: 1 }, { unique: true });

const referenceSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    name: { type: String, required: true }, // e.g. refs/heads/main, refs/tags/v1.0.0
    targetHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true, collection: 'References' }
);

referenceSchema.index({ repositoryId: 1, name: 1 }, { unique: true });

const transferSessionSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    direction: { type: String, enum: ['push', 'fetch', 'clone'], required: true },
    status: {
      type: String,
      enum: ['open', 'uploading', 'committed', 'aborted', 'expired'],
      default: 'open'
    },
    refUpdates: {
      type: [
        {
          ref: String,
          oldHash: { type: String, default: null },
          newHash: String
        }
      ],
      default: []
    },
    missingHashes: { type: [String], default: [] },
    receivedHashes: { type: [String], default: [] },
    bytesTransferred: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, collection: 'TransferSessions' }
);

transferSessionSchema.index({ status: 1, expiresAt: 1 });

export const Repository =
  mongoose.models.Repository || mongoose.model('Repository', repositorySchema);
export const RepositoryMember =
  mongoose.models.RepositoryMember || mongoose.model('RepositoryMember', repositoryMemberSchema);
export const Reference =
  mongoose.models.Reference || mongoose.model('Reference', referenceSchema);
export const TransferSession =
  mongoose.models.TransferSession || mongoose.model('TransferSession', transferSessionSchema);
