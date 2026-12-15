import mongoose from 'mongoose';

const { Schema } = mongoose;

const pullRequestSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    number: { type: Number, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: '' },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assigneeIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    reviewerIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    sourceBranch: { type: String, required: true },
    targetBranch: { type: String, required: true },
    status: { type: String, enum: ['open', 'merged', 'closed'], default: 'open' },
    mergeCommitHash: { type: String, default: null }
  },
  { timestamps: true, collection: 'PullRequests' }
);
pullRequestSchema.index({ repositoryId: 1, number: 1 }, { unique: true });
pullRequestSchema.index({ authorId: 1, createdAt: -1 });
pullRequestSchema.index({ assigneeIds: 1, updatedAt: -1 });
pullRequestSchema.index({ reviewerIds: 1, updatedAt: -1 });
pullRequestSchema.index({ status: 1, updatedAt: -1 });

const reviewSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: 'PullRequest', required: true, index: true },
    reviewerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    state: {
      type: String,
      enum: ['approved', 'changes_requested', 'commented'],
      required: true
    },
    body: { type: String, default: '' }
  },
  { timestamps: true, collection: 'Reviews' }
);
reviewSchema.index({ reviewerId: 1, createdAt: -1 });

const issueSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    number: { type: Number, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, default: '' },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    labels: { type: [String], default: [] },
    assigneeIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] }
  },
  { timestamps: true, collection: 'Issues' }
);
issueSchema.index({ repositoryId: 1, number: 1 }, { unique: true });
issueSchema.index({ authorId: 1, createdAt: -1 });

const commentSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    targetType: { type: String, enum: ['pull_request', 'issue', 'commit'], required: true },
    targetId: { type: String, required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true },
    filePath: { type: String, default: null },
    lineNumber: { type: Number, default: null }
  },
  { timestamps: true, collection: 'Comments' }
);
commentSchema.index({ authorId: 1, createdAt: -1 });
commentSchema.index({ repositoryId: 1, targetType: 1, targetId: 1, createdAt: 1 });

const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', default: null },
    type: { type: String, required: true },
    title: { type: String, required: true },
    link: { type: String, default: '' },
    readAt: { type: Date, default: null }
  },
  { timestamps: true, collection: 'Notifications' }
);

const activityLogSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', default: null, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    action: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, collection: 'ActivityLogs' }
);
activityLogSchema.index({ actorId: 1, createdAt: -1 });
activityLogSchema.index({ repositoryId: 1, createdAt: -1 });

export const PullRequest =
  mongoose.models.PullRequest || mongoose.model('PullRequest', pullRequestSchema);
export const Review = mongoose.models.Review || mongoose.model('Review', reviewSchema);
export const Issue = mongoose.models.Issue || mongoose.model('Issue', issueSchema);
export const Comment = mongoose.models.Comment || mongoose.model('Comment', commentSchema);
export const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
export const ActivityLog =
  mongoose.models.ActivityLog || mongoose.model('ActivityLog', activityLogSchema);
