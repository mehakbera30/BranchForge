import { buildDiffHunks, buildSplitRows, computeMyersDiff, splitLines } from '@branchforge/diff-engine';

const oldAuthCode = `import express from "express";

const router = express.Router();

const expiresIn = "30d";
`;

const newAuthCode = `import express from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

const router = express.Router();

const expiresIn = "15m";

const generateToken = (user) => {
  return jwt.sign(
    { id: user.id },
    process.env.JWT_SECRET,
    { expiresIn }
  );
};
`;

const ops = computeMyersDiff(splitLines(oldAuthCode), splitLines(newAuthCode));
const hunks = buildDiffHunks(ops, 3);
const splitHunks = buildSplitRows(hunks);

export const DEMO_PULL_REQUESTS = [
  {
    id: 'demo-pr-1',
    number: 1,
    title: 'Implement JWT authentication & bcrypt password hashing',
    description: 'Adds short-lived access tokens and token rotation middleware.',
    sourceBranch: 'feature-authentication',
    targetBranch: 'main',
    status: 'open',
    mergeable: true,
    isDemo: true,
    diff: {
      summary: { filesChanged: 1, additions: 10, deletions: 1 },
      files: [
        {
          filePath: 'src/routes/auth.js',
          status: 'modified',
          binary: false,
          additions: 10,
          deletions: 1,
          hunks,
          splitHunks
        }
      ]
    },
    conflicts: [],
    comments: [
      {
        id: 'demo-c-1',
        filePath: 'src/routes/auth.js',
        lineNumber: 7,
        body: 'Shortening expiry to 15m looks great alongside refresh rotation.'
      }
    ],
    reviews: [
      { id: 'demo-r-1', state: 'approved', body: 'Clean token signing flow (Demo).' }
    ]
  },
  {
    id: 'demo-pr-2',
    number: 2,
    title: 'Update workspace theme defaults & rate limit config',
    description: 'Demonstrates 3-panel conflict resolution across 2 conflicting files.',
    sourceBranch: 'feature-auth',
    targetBranch: 'main',
    status: 'open',
    mergeable: false,
    isDemo: true,
    diff: {
      summary: { filesChanged: 2, additions: 4, deletions: 4 },
      files: []
    },
    conflicts: [
      {
        path: 'src/config/limits.js',
        type: 'content',
        currentText: 'export const limit = 10;\nexport const retries = 3;\n',
        incomingText: 'export const limit = 20;\nexport const retries = 3;\n',
        mergedText:
          '<<<<<<< main\nexport const limit = 10;\n=======\nexport const limit = 20;\n>>>>>>> feature-auth\nexport const retries = 3;\n'
      },
      {
        path: 'src/styles/theme.js',
        type: 'content',
        currentText: 'export const theme = "light";\nexport const dense = true;\n',
        incomingText: 'export const theme = "dark";\nexport const dense = true;\n',
        mergedText:
          '<<<<<<< main\nexport const theme = "light";\n=======\nexport const theme = "dark";\n>>>>>>> feature-auth\nexport const dense = true;\n'
      }
    ],
    comments: [],
    reviews: []
  }
];
