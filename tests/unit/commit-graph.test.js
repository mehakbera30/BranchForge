import { describe, expect, it } from 'vitest';
import {
  computeLineage,
  filterCommits,
  layoutCommitDag
} from '../../apps/web/src/features/commitGraph/dagLayout.js';
import { DEMO_COMMITS } from '../../apps/web/src/services/demoData.js';

describe('Phase 9 Commit Graph DAG layout, lineage highlighting, and filters', () => {
  it('lays out a branching and merging DAG left-to-right with parents strictly left of children', () => {
    const layout = layoutCommitDag(DEMO_COMMITS);

    expect(layout.nodes).toHaveLength(8);
    expect(layout.edges).toHaveLength(8);

    const pos = new Map(layout.nodes.map((n) => [n.hash, n]));
    for (const node of layout.nodes) {
      for (const parentHash of node.parents) {
        expect(pos.get(parentHash).col).toBeLessThan(node.col);
        expect(pos.get(parentHash).x).toBeLessThan(node.x);
      }
    }

    // Parallel branches c229ef1 and e02dc71 sit in the same column on distinct Y lanes
    const cNode = layout.nodes.find((n) => n.shortHash === 'c229ef1');
    const eNode = layout.nodes.find((n) => n.shortHash === 'e02dc71');
    expect(cNode.col).toBe(eNode.col);
    expect(cNode.lane).not.toBe(eNode.lane);
  });

  it('computes exact ancestor and descendant sets for any selected commit', () => {
    const layout = layoutCommitDag(DEMO_COMMITS);
    const eNode = layout.nodes.find((n) => n.shortHash === 'e02dc71');

    const { ancestors, descendants } = computeLineage(
      eNode.hash,
      layout.commitMap,
      layout.childrenMap
    );

    const shortAnc = [...ancestors].map((h) => layout.commitMap.get(h).shortHash).sort();
    const shortDesc = [...descendants].map((h) => layout.commitMap.get(h).shortHash).sort();

    expect(shortAnc).toEqual(['a83fd21', 'bd391a2']);
    expect(shortDesc).toEqual(['a77de34', 'b92cf16', 'f72ba91']);
  });

  it('filters commits by branch, author, query, and date range', () => {
    expect(filterCommits(DEMO_COMMITS, { branch: 'feature-editor' }).map((c) => c.shortHash)).toEqual([
      'd11fa82'
    ]);
    expect(filterCommits(DEMO_COMMITS, { author: 'aarav' }).map((c) => c.shortHash)).toEqual([
      'c229ef1',
      'd11fa82'
    ]);
    expect(filterCommits(DEMO_COMMITS, { query: 'merge' }).map((c) => c.shortHash)).toEqual([
      'a77de34'
    ]);
    expect(
      filterCommits(DEMO_COMMITS, { dateFrom: '2026-12-14', dateTo: '2026-12-14' }).map(
        (c) => c.shortHash
      )
    ).toEqual(['a77de34', 'b92cf16']);
  });
});
