import mongoose from 'mongoose';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 39,
      match: /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80
    },
    passwordHash: {
      type: String,
      required: true
    },
    pendingVerification: Boolean,
    challenge: { type: Schema.Types.Mixed, default: undefined },
    avatar: String,
    website: String,
    github: String,
    linkedin: String,
    following: { type: [String], default: [], index: true },
    bio: {
      type: String,
      default: '',
      maxlength: 280
    }
  },
  { timestamps: true, collection: 'Users' }
);

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    userAgent: { type: String, default: '' },
    ipAddress: { type: String, default: '' },
    expiresAt: { type: Date, required: true, index: true },
    revokedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: 'Sessions' }
);

const accessTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    tokenHash: { type: String, required: true, unique: true },
    prefix: { type: String, required: true },
    scopes: {
      type: [String],
      default: ['repo:read', 'repo:write']
    },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: 'AccessTokens' }
);

export const User = mongoose.models.User || mongoose.model('User', userSchema);
export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);
export const AccessToken = mongoose.models.AccessToken || mongoose.model('AccessToken', accessTokenSchema);
