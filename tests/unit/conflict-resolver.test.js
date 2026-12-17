import { describe, expect, it } from 'vitest';
import { parseConflictBlocks } from '../../apps/web/src/features/review/ConflictResolver.jsx';

describe('Phase 11 ConflictResolver marker parser', () => {
  it('detects and slices multiple conflict regions cleanly', () => {
    const text = [
      'const app = true;',
      '<<<<<<< main',
      'const limit = 10;',
      '=======',
      'const limit = 20;',
      '>>>>>>> feature-auth',
      'const middle = "ok";',
      '<<<<<<< main',
      'const theme = "light";',
      '=======',
      'const theme = "dark";',
      '>>>>>>> feature-auth',
      ''
    ].join('\n');

    const blocks = parseConflictBlocks(text);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].currentChunk).toBe('const limit = 10;\n');
    expect(blocks[0].incomingChunk).toBe('const limit = 20;\n');
    expect(blocks[1].currentChunk).toBe('const theme = "light";\n');
    expect(blocks[1].incomingChunk).toBe('const theme = "dark";\n');
  });

  it('returns empty array once all conflict markers are resolved', () => {
    expect(parseConflictBlocks('const limit = 20;\nconst theme = "dark";\n')).toEqual([]);
  });
});
