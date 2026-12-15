import { BranchForgeError } from '@branchforge/shared';

/**
 * Parse a BranchForge remote repository URL into origin, owner, repo, and API sync base.
 * Accepts URLs like:
 *   - http://localhost:4000/mehak/FlowStudio
 *   - http://127.0.0.1:4000/api/repos/mehak/FlowStudio
 *
 * @param {string} rawUrl
 * @returns {{ url: string, origin: string, owner: string, repo: string, apiRepoBase: string }}
 */
export function parseRemoteUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new BranchForgeError(`Invalid remote URL: "${rawUrl}"`, {
      code: 'INVALID_REMOTE_URL',
      hint: 'Expected format: http://localhost:4000/<owner>/<repo>'
    });
  }

  const parts = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  let owner;
  let repo;

  if (parts.length >= 4 && parts[0] === 'api' && parts[1] === 'repos') {
    owner = parts[2];
    repo = parts[3];
  } else if (parts.length === 2) {
    [owner, repo] = parts;
  } else {
    throw new BranchForgeError(`Remote URL must end with /<owner>/<repo>: "${rawUrl}"`, {
      code: 'INVALID_REMOTE_URL',
      hint: 'Example: http://localhost:4000/mehak/FlowStudio'
    });
  }

  repo = repo.replace(/\.forge$/, '');
  const origin = parsed.origin;
  return {
    url: `${origin}/${owner}/${repo}`,
    origin,
    owner,
    repo,
    apiRepoBase: `${origin}/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  };
}
