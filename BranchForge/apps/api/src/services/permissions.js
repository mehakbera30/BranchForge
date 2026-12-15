/**
 * Role hierarchy and capability matrix for BranchForge repositories:
 *  - viewer (1): read public/private repos, pull/fetch/clone, star/bookmark, comment
 *  - contributor (2): viewer + push non-protected branches, open PRs/issues
 *  - maintainer (3): contributor + push protected branches, merge PRs, manage refs
 *  - administrator (4): maintainer + edit repo metadata, archive, manage members
 *  - owner (5): administrator + delete repository, transfer ownership
 */
export const ROLE_RANK = Object.freeze({
  viewer: 1,
  contributor: 2,
  maintainer: 3,
  administrator: 4,
  owner: 5
});

export const VALID_ROLES = Object.keys(ROLE_RANK);

export function hasMinimumRole(userRole, requiredRole) {
  return (ROLE_RANK[userRole] || 0) >= (ROLE_RANK[requiredRole] || Infinity);
}

/**
 * Resolve a user's effective role on a repository.
 *
 * @param {object} repo
 * @param {string|null} userId
 * @param {object|null} memberRecord
 * @returns {'owner'|'administrator'|'maintainer'|'contributor'|'viewer'|null}
 */
export function resolveEffectiveRole(repo, userId, memberRecord) {
  if (userId && String(repo.ownerId) === String(userId)) {
    return 'owner';
  }
  if (memberRecord && memberRecord.role) {
    return memberRecord.role;
  }
  if (repo.visibility === 'public') {
    return 'viewer';
  }
  return null;
}

export function canPerformAction(role, action, { archived = false } = {}) {
  if (!role) return false;
  if (archived && action !== 'read' && action !== 'admin' && action !== 'owner') {
    return false;
  }

  switch (action) {
    case 'read':
      return hasMinimumRole(role, 'viewer');
    case 'write':
    case 'push':
      return hasMinimumRole(role, 'contributor');
    case 'push_protected':
    case 'merge':
      return hasMinimumRole(role, 'maintainer');
    case 'admin':
      return hasMinimumRole(role, 'administrator');
    case 'owner':
      return hasMinimumRole(role, 'owner');
    default:
      return false;
  }
}
