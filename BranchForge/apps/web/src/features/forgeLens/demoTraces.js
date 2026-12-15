/**
 * Clearly labeled demo operation traces matching the BranchForge guide's
 * interview demonstration and snapshot insights examples.
 */
export const DEMO_FORGELENS_TRACES = [
  {
    operationId: 'demo-op-commit-auth',
    repositoryId: 'FlowStudio (Demo)',
    command: 'forge commit -m "Implement authentication"',
    timestamp: '2026-12-14T16:00:00.000Z',
    durationMs: 12,
    outcome: 'success',
    isDemo: true,
    beforeState: {
      branch: 'main',
      headHash: 'f72ba91c00112233445566778899aabbccddeeff00112233445566778899aabb',
      indexCount: 24
    },
    afterState: {
      branch: 'main',
      headHash: 'a77de34b912c00112233445566778899aabbccddeeff00112233445566778899',
      rootTreeHash: '71a90c42e8120000111122223333444455556666777788889999aaaabbbbcccc',
      indexCount: 24
    },
    summary: {
      filesProcessed: 24,
      objectsReused: 19,
      newObjects: 5,
      bytesSaved: 79872
    },
    stages: [
      {
        stage: 'Read index',
        status: 'completed',
        durationMs: 2,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 0,
        bytesSaved: 0,
        detail: 'Loaded 24 staged entries from .forge/index.',
        explanation: 'Reads the flat POSIX-sorted staging table mapping file paths to SHA-256 blob hashes.',
        nodes: []
      },
      {
        stage: 'Resolve file objects',
        status: 'completed',
        durationMs: 4,
        filesProcessed: 24,
        objectsReused: 19,
        newObjects: 0,
        bytesSaved: 79872,
        detail: '19 unchanged blobs reused from store; 5 auth blobs updated.',
        explanation: 'Compares index blob hashes against HEAD tree: identical files skip compression and disk writes.',
        nodes: [
          { id: 'b111111', type: 'blob', label: 'src/routes/auth.js', shortHash: 'b111111', reused: false },
          { id: 'b222222', type: 'blob', label: 'src/utils/jwt.js', shortHash: 'b222222', reused: false },
          { id: 'b333333', type: 'blob', label: 'src/App.jsx', shortHash: 'b333333', reused: true },
          { id: 'b444444', type: 'blob', label: 'package.json', shortHash: 'b444444', reused: true }
        ]
      },
      {
        stage: 'Build tree objects',
        status: 'completed',
        durationMs: 3,
        filesProcessed: 24,
        objectsReused: 2,
        newObjects: 2,
        bytesSaved: 0,
        detail: 'Constructed root tree 71a90c4 (reused docs/ and public/ subtrees).',
        explanation: 'Builds directory trees bottom-up; unchanged subdirectories yield identical SHA-256 tree hashes.',
        nodes: [
          { id: 't111111', type: 'tree', label: 'src/', shortHash: 't111111', reused: false },
          { id: 't222222', type: 'tree', label: 'docs/', shortHash: 't222222', reused: true },
          { id: '71a90c4', type: 'tree', label: 'root tree', shortHash: '71a90c4', reused: false }
        ]
      },
      {
        stage: 'Create commit',
        status: 'completed',
        durationMs: 2,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 1,
        bytesSaved: 0,
        detail: 'Commit a77de34 -> tree 71a90c4 (parent f72ba91).',
        explanation: 'Hashes commit metadata (tree, parent, author, ISO timestamp, message) with SHA-256 and compresses via Zlib.',
        nodes: [
          { id: 'a77de34', type: 'commit', label: 'Implement authentication', shortHash: 'a77de34', reused: false }
        ]
      },
      {
        stage: 'Update reference',
        status: 'completed',
        durationMs: 1,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 0,
        bytesSaved: 0,
        detail: 'refs/heads/main atomically advanced f72ba91 -> a77de34.',
        explanation: 'Acquires exclusive .lock on refs/heads/main, writes new hash atomically, and appends .forge/logs/ entry.',
        nodes: [
          { id: 'ref-main', type: 'commit', label: 'HEAD -> main (a77de34)', shortHash: 'a77de34', reused: false }
        ]
      }
    ]
  },
  {
    operationId: 'demo-op-repeat-edit',
    repositoryId: 'FlowStudio (Demo)',
    command: 'forge commit -m "Tighten JWT expiry to 15m"',
    timestamp: '2026-12-14T16:12:00.000Z',
    durationMs: 7,
    outcome: 'success',
    isDemo: true,
    beforeState: {
      branch: 'main',
      headHash: 'a77de34b912c00112233445566778899aabbccddeeff00112233445566778899',
      indexCount: 24
    },
    afterState: {
      branch: 'main',
      headHash: 'b92cf16a8d3f220190ab44123ef9900112233445566778899aabbccddeeff00',
      rootTreeHash: '9e8812af00112233445566778899aabbccddeeff00112233445566778899aabb',
      indexCount: 24
    },
    summary: {
      filesProcessed: 24,
      objectsReused: 23,
      newObjects: 3,
      bytesSaved: 98400
    },
    stages: [
      {
        stage: 'Read index',
        status: 'completed',
        durationMs: 1,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 0,
        bytesSaved: 0,
        detail: 'Loaded 24 staged entries.',
        explanation: 'Only 1 file (src/utils/jwt.js) has a new blob hash in .forge/index.',
        nodes: []
      },
      {
        stage: 'Resolve file objects',
        status: 'completed',
        durationMs: 2,
        filesProcessed: 24,
        objectsReused: 23,
        newObjects: 0,
        bytesSaved: 98400,
        detail: '23 of 24 blobs reused unchanged; 1 modified blob.',
        explanation: 'Demonstrates CAS deduplication: editing one file leaves 23 existing blob objects untouched.',
        nodes: [
          { id: 'b229999', type: 'blob', label: 'src/utils/jwt.js (edited)', shortHash: 'b229999', reused: false },
          { id: 'b111111', type: 'blob', label: 'src/routes/auth.js', shortHash: 'b111111', reused: true },
          { id: 'b333333', type: 'blob', label: 'src/App.jsx', shortHash: 'b333333', reused: true }
        ]
      },
      {
        stage: 'Build tree objects',
        status: 'completed',
        durationMs: 2,
        filesProcessed: 24,
        objectsReused: 3,
        newObjects: 2,
        bytesSaved: 0,
        detail: 'Reused all unaffected subtrees; wrote new src/ and root tree 9e8812a.',
        explanation: 'Structural sharing: only directories along the path to the edited file get new tree hashes.',
        nodes: [
          { id: 't999999', type: 'tree', label: 'src/ (updated)', shortHash: 't999999', reused: false },
          { id: 't222222', type: 'tree', label: 'docs/ (reused)', shortHash: 't222222', reused: true },
          { id: '9e8812a', type: 'tree', label: 'root tree', shortHash: '9e8812a', reused: false }
        ]
      },
      {
        stage: 'Create commit',
        status: 'completed',
        durationMs: 1,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 1,
        bytesSaved: 0,
        detail: 'Commit b92cf16 -> tree 9e8812a (parent a77de34).',
        explanation: 'Links the new snapshot to parent a77de34.',
        nodes: [
          { id: 'b92cf16', type: 'commit', label: 'Tighten JWT expiry to 15m', shortHash: 'b92cf16', reused: false }
        ]
      },
      {
        stage: 'Update reference',
        status: 'completed',
        durationMs: 1,
        filesProcessed: 24,
        objectsReused: 0,
        newObjects: 0,
        bytesSaved: 0,
        detail: 'refs/heads/main moved a77de34 -> b92cf16.',
        explanation: 'Branch tip moves atomically without copying repository files.',
        nodes: [
          { id: 'ref-main-2', type: 'commit', label: 'HEAD -> main (b92cf16)', shortHash: 'b92cf16', reused: false }
        ]
      }
    ]
  }
];
