import { colorize, supportsColor } from './format.js';

/**
 * Render structured file diffs in colorized unified or side-by-side split format.
 *
 * @param {Array<object>} files
 * @param {{ split?: boolean }} [options]
 */
export function printFileDiffs(files, { split = false } = {}) {
  const useColor = supportsColor();

  for (const file of files) {
    process.stdout.write(colorize(`diff --forge a/${file.filePath} b/${file.filePath}\n`, 'bold', useColor));

    if (file.binary) {
      process.stdout.write(colorize('Binary files differ\n\n', 'yellow', useColor));
      continue;
    }

    if (file.tooLarge) {
      process.stdout.write(colorize('Diff skipped: file exceeds diff size limit\n\n', 'yellow', useColor));
      continue;
    }

    if (split) {
      for (const hunk of file.splitHunks) {
        process.stdout.write(`${colorize(hunk.header, 'cyan', useColor)}\n`);
        for (const row of hunk.rows) {
          const leftNum = row.leftLineNumber ? String(row.leftLineNumber).padStart(4) : '    ';
          const rightNum = row.rightLineNumber ? String(row.rightLineNumber).padStart(4) : '    ';
          const leftTxt = (row.leftText ?? '').slice(0, 42).padEnd(42);
          const rightTxt = (row.rightText ?? '').slice(0, 42);

          if (row.type === 'equal') {
            process.stdout.write(` ${leftNum} ${leftTxt} | ${rightNum} ${rightTxt}\n`);
          } else if (row.type === 'delete') {
            process.stdout.write(
              `${colorize(`-${leftNum} ${leftTxt}`, 'red', useColor)} | ${rightNum}\n`
            );
          } else if (row.type === 'insert') {
            process.stdout.write(
              ` ${leftNum} ${''.padEnd(42)} | ${colorize(`+${rightNum} ${rightTxt}`, 'green', useColor)}\n`
            );
          } else {
            process.stdout.write(
              `${colorize(`-${leftNum} ${leftTxt}`, 'red', useColor)} | ${colorize(`+${rightNum} ${rightTxt}`, 'green', useColor)}\n`
            );
          }
        }
      }
      process.stdout.write('\n');
      continue;
    }

    const oldLabel = file.status === 'added' ? '/dev/null' : `a/${file.filePath}`;
    const newLabel = file.status === 'deleted' ? '/dev/null' : `b/${file.filePath}`;
    process.stdout.write(`--- ${oldLabel}\n+++ ${newLabel}\n`);

    for (const hunk of file.hunks) {
      process.stdout.write(`${colorize(hunk.header, 'cyan', useColor)}\n`);
      for (const op of hunk.lines) {
        if (op.type === 'insert') {
          process.stdout.write(`${colorize(`+${op.line}`, 'green', useColor)}\n`);
        } else if (op.type === 'delete') {
          process.stdout.write(`${colorize(`-${op.line}`, 'red', useColor)}\n`);
        } else {
          process.stdout.write(` ${op.line}\n`);
        }
      }
    }
    process.stdout.write('\n');
  }
}
