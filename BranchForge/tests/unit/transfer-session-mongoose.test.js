import { afterEach, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { TransferSession } from '../../apps/api/src/models/index.js';
import { createMongooseStore } from '../../apps/api/src/services/dataStore.js';
import { createSyncController } from '../../apps/api/src/controllers/syncController.js';

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const repositoryId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const doc = new TransferSession({ repositoryId, userId, direction: 'push', expiresAt: new Date(Date.now() + 60000) });
  vi.spyOn(TransferSession, 'findById').mockResolvedValue(doc);
  vi.spyOn(TransferSession, 'findByIdAndUpdate').mockResolvedValue(doc);
  vi.spyOn(TransferSession, 'create').mockResolvedValue(doc);
  return { doc, store: createMongooseStore(), repo: { id: String(repositoryId) }, user: { id: String(userId) } };
}

it('normalizes Mongo ObjectIds on transfer creation, retrieval and update', async () => {
  const { doc, store, repo, user } = fixture();
  for (const session of [await store.createTransferSession({}), await store.findTransferSession(doc.id),
    await store.updateTransferSession(doc.id, { status: 'uploading' })]) {
    expect(session).toMatchObject({ id: doc.id, repositoryId: repo.id, userId: user.id });
    expect(session.expiresAt).toBeInstanceOf(Date);
  }
});

it.each(['owner', 'other user', 'other repository'])('checks Mongo session ownership during upload for %s', async scenario => {
  const { doc, store, repo, user } = fixture();
  if (scenario === 'other user') user.id = String(new mongoose.Types.ObjectId());
  if (scenario === 'other repository') repo.id = String(new mongoose.Types.ObjectId());
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const controller = createSyncController(store, { getObjectStore: () => ({}) });
  await controller.uploadBatch({ repo, auth: { user }, body: { sessionId: doc.id, objects: [] } }, res, err => { throw err; });
  if (scenario === 'owner') {
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    expect(TransferSession.findByIdAndUpdate).toHaveBeenCalledOnce();
  } else {
    expect(res.status).toHaveBeenCalledWith(404);
    expect(TransferSession.findByIdAndUpdate).not.toHaveBeenCalled();
  }
});
