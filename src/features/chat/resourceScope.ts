import type { ChatResourceScope } from "../../storage/workspace";

export const emptyResourceScope: ChatResourceScope = { references: [], editable: [], autoInclude: true };

export function grantResources(scope: ChatResourceScope, keys: readonly string[], read: boolean, edit: boolean): ChatResourceScope {
  return {
    ...scope,
    references: read ? [...new Set([...scope.references, ...keys])] : scope.references,
    editable: edit ? [...new Set([...scope.editable, ...keys])] : scope.editable,
  };
}

export function pruneResourceScope(scope: ChatResourceScope, live: ReadonlySet<string>): ChatResourceScope {
  const references = scope.references.filter((key) => live.has(key));
  const editable = scope.editable.filter((key) => live.has(key));
  return references.length === scope.references.length && editable.length === scope.editable.length
    ? scope : { ...scope, references, editable };
}

export interface AuthorizedRetry {
  sessionId: string;
  token: string;
  instruction: string;
}
