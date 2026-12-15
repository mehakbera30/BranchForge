/**
 * Clearly labeled demonstration records used when exploring BranchForge in Demo Mode
 * (without a running MongoDB/Express backend). Never presented as live production metrics.
 */

export const DEMO_USER = {
  username: 'mehakbera30',
  displayName: 'Mehak Bera'
};

export const DEMO_REPOSITORIES = [
  {
    id: 'demo-flowstudio',
    ownerUsername: 'mehakbera30',
    name: 'FlowStudio',
    fullName: 'mehakbera30/FlowStudio',
    language: 'JavaScript',
    visibility: 'public',
    description: 'Visual workflow orchestration engine powered by BranchForge snapshots.',
    defaultBranch: 'main',
    branchesCount: 5,
    tagsCount: 12,
    commitsCount: 128,
    starCount: 42,
    storageText: '18.4 MB compressed',
    updatedText: '2 min ago (Demo)',
    isDemo: true
  },
  {
    id: 'demo-devincident',
    ownerUsername: 'mehakbera30',
    name: 'DevIncident',
    fullName: 'mehakbera30/DevIncident',
    language: 'JavaScript',
    visibility: 'public',
    description: 'Real-time incident timeline & postmortem response workspace.',
    defaultBranch: 'main',
    branchesCount: 4,
    tagsCount: 8,
    commitsCount: 342,
    starCount: 31,
    storageText: '64.2 MB compressed',
    updatedText: '3 hours ago (Demo)',
    isDemo: true
  },
  {
    id: 'demo-withusync',
    ownerUsername: 'mehakbera30',
    name: 'With-u-Sync',
    fullName: 'mehakbera30/With-u-Sync',
    language: 'JavaScript',
    visibility: 'private',
    description: 'Incremental peer-to-peer object replication experiments.',
    defaultBranch: 'main',
    branchesCount: 3,
    tagsCount: 4,
    commitsCount: 215,
    starCount: 19,
    storageText: '41.0 MB compressed',
    updatedText: 'Yesterday (Demo)',
    isDemo: true
  },
  {
    id: 'demo-coderound',
    ownerUsername: 'mehakbera30',
    name: 'CodeRound',
    fullName: 'mehakbera30/CodeRound',
    language: 'JavaScript',
    visibility: 'public',
    description: 'Interactive technical interview sandbox and algorithm visualizer.',
    defaultBranch: 'main',
    branchesCount: 2,
    tagsCount: 5,
    commitsCount: 178,
    starCount: 27,
    storageText: '22.8 MB compressed',
    updatedText: '2 days ago (Demo)',
    isDemo: true
  }
];

export const DEMO_TREE_ENTRIES = [
  { name: 'public', path: 'public', type: 'tree', mode: '040000', hash: 'b1e2041f881a', subject: 'Update application assets', updated: 'Yesterday' },
  { name: 'src', path: 'src', type: 'tree', mode: '040000', hash: '9c41ad207b31', subject: 'Improve workflow execution', updated: '12 min ago' },
  { name: 'tests', path: 'tests', type: 'tree', mode: '040000', hash: '4f28de9910ac', subject: 'Add rule validation tests', updated: '2 hours ago' },
  { name: '.forgeignore', path: '.forgeignore', type: 'blob', mode: '100644', hash: '71a90c42e812', subject: 'Ignore generated files', updated: 'Yesterday' },
  { name: 'README.md', path: 'README.md', type: 'blob', mode: '100644', hash: '32f018ab45dd', subject: 'Update documentation', updated: '30 min ago' },
  { name: 'package.json', path: 'package.json', type: 'blob', mode: '100644', hash: '8f2c91a4b211', subject: 'Update dependencies', updated: '3 days ago' },
  { name: 'vite.config.js', path: 'vite.config.js', type: 'blob', mode: '100644', hash: 'c229ef1800ab', subject: 'Configure production build', updated: '4 days ago' }
];

export const DEMO_FILES_CONTENT = {
  'README.md': `# FlowStudio (Demo Snapshot)

FlowStudio is a visual workflow orchestration workspace versioned with BranchForge.

## Local CLI Commands

\`\`\`powershell
forge clone http://localhost:4000/mehakbera30/FlowStudio
forge status
forge add .
forge commit -m "Update workflow nodes"
\`\`\`
`,
  '.forgeignore': `node_modules/
dist/
*.log
.env
`,
  'package.json': `{
  "name": "flowstudio-demo",
  "version": "1.2.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  }
}
`,
  'vite.config.js': `import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 }
});
`,
  'src/engine.js': `export function executeStep(node, context) {
  return {
    nodeId: node.id,
    status: 'completed',
    timestamp: new Date().toISOString()
  };
}
`
};

export const DEMO_COMMITS = [
  {
    hash: 'a83fd21000000000000000000000000000000000000000000000000000000001',
    shortHash: 'a83fd21',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-08T10:00:00.000Z',
    message: 'Initial commit: scaffold FlowStudio monorepo',
    parents: [],
    refs: [],
    snapshotText: 'export const version = "0.1.0";\nexport const steps = [];\n'
  },
  {
    hash: 'bd391a2000000000000000000000000000000000000000000000000000000002',
    shortHash: 'bd391a2',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-10T11:30:00.000Z',
    message: 'Add REST APIs and workflow runner',
    parents: ['a83fd21000000000000000000000000000000000000000000000000000000001'],
    refs: [],
    snapshotText: 'export const version = "0.2.0";\nexport const steps = ["init"];\n'
  },
  {
    hash: 'c229ef1000000000000000000000000000000000000000000000000000000003',
    shortHash: 'c229ef1',
    author: 'Aarav Sharma <aarav@example.com>',
    timestamp: '2026-12-11T14:00:00.000Z',
    message: 'Prototype node canvas editor state',
    parents: ['bd391a2000000000000000000000000000000000000000000000000000000002'],
    refs: [],
    snapshotText: 'export const version = "0.2.1-editor";\nexport const steps = ["init", "canvas"];\n'
  },
  {
    hash: 'e02dc71000000000000000000000000000000000000000000000000000000004',
    shortHash: 'e02dc71',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-11T16:20:00.000Z',
    message: 'Improved authentication and JWT middleware',
    parents: ['bd391a2000000000000000000000000000000000000000000000000000000002'],
    refs: [],
    snapshotText: 'export const version = "0.3.0";\nexport const auth = true;\nexport const steps = ["init"];\n'
  },
  {
    hash: 'd11fa82000000000000000000000000000000000000000000000000000000005',
    shortHash: 'd11fa82',
    author: 'Aarav Sharma <aarav@example.com>',
    timestamp: '2026-12-12T12:40:00.000Z',
    message: 'Add interactive node inspector panel',
    parents: ['c229ef1000000000000000000000000000000000000000000000000000000003'],
    refs: ['feature-editor'],
    snapshotText: 'export const version = "0.3.0-editor";\nexport const steps = ["init", "canvas", "inspector"];\n'
  },
  {
    hash: 'f72ba91000000000000000000000000000000000000000000000000000000006',
    shortHash: 'f72ba91',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-13T09:15:00.000Z',
    message: 'Configure production build and Vite assets',
    parents: ['e02dc71000000000000000000000000000000000000000000000000000000004'],
    refs: [],
    snapshotText: 'export const version = "0.3.1";\nexport const auth = true;\nexport const steps = ["init", "build"];\n'
  },
  {
    hash: 'a77de34000000000000000000000000000000000000000000000000000000007',
    shortHash: 'a77de34',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-14T15:30:00.000Z',
    message: 'Merge workflow editor into main',
    parents: [
      'f72ba91000000000000000000000000000000000000000000000000000000006',
      'd11fa82000000000000000000000000000000000000000000000000000000005'
    ],
    refs: [],
    snapshotText: 'export const version = "0.4.0";\nexport const auth = true;\nexport const steps = ["init", "canvas", "inspector", "build"];\n'
  },
  {
    hash: 'b92cf16000000000000000000000000000000000000000000000000000000008',
    shortHash: 'b92cf16',
    author: 'Mehak Bera <mehak@example.com>',
    timestamp: '2026-12-14T17:15:00.000Z',
    message: 'Improve workflow execution and validation rules',
    parents: ['a77de34000000000000000000000000000000000000000000000000000000007'],
    refs: ['main', 'HEAD'],
    snapshotText: 'export const version = "0.4.1";\nexport const auth = true;\nexport const validate = true;\nexport const steps = ["init", "canvas", "inspector", "build"];\n'
  }
];

export const DEMO_HEATMAP_WEEKS = Array.from({ length: 18 }, (_, w) =>
  Array.from({ length: 7 }, (__, d) => ((w * 5 + d * 3) % 5))
);
