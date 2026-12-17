#!/usr/bin/env node

import { Command } from 'commander';
import { registerAddCommand } from '../commands/add.js';
import { registerAuthCommands } from '../commands/auth.js';
import { registerBranchCommand } from '../commands/branch.js';
import { registerCheckoutCommand } from '../commands/checkout.js';
import { registerCommitCommand } from '../commands/commit.js';
import { registerDiffCommand } from '../commands/diff.js';
import { registerInitCommand } from '../commands/init.js';
import { registerInspectCommand } from '../commands/inspect.js';
import { registerLogCommand } from '../commands/log.js';
import { registerMergeCommand } from '../commands/merge.js';
import { registerRemoteCommand } from '../commands/remote.js';
import { registerRestoreCommand } from '../commands/restore.js';
import { registerShowCommand } from '../commands/show.js';
import { registerStatsCommand } from '../commands/stats.js';
import { registerStatusCommand } from '../commands/status.js';
import { registerSyncCommands } from '../commands/sync.js';
import { registerTagCommand } from '../commands/tag.js';
import { registerVerifyCommand } from '../commands/verify.js';
import { registerVisualizeCommand } from '../commands/visualize.js';

const program = new Command();

program
  .name('forge')
  .description('BranchForge — Distributed version control system built from scratch')
  .version('0.1.0')
  .option('--json', 'Emit machine-readable JSON output', false);

registerInitCommand(program);
registerStatusCommand(program);
registerAddCommand(program);
registerCommitCommand(program);
registerLogCommand(program);
registerRestoreCommand(program);
registerBranchCommand(program);
registerCheckoutCommand(program);
registerDiffCommand(program);
registerShowCommand(program);
registerMergeCommand(program);
registerInspectCommand(program);
registerVerifyCommand(program);
registerTagCommand(program);
registerStatsCommand(program);
registerAuthCommands(program);
registerRemoteCommand(program);
registerSyncCommands(program);
registerVisualizeCommand(program);

await program.parseAsync(process.argv);
