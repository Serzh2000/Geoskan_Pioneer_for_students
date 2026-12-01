import type { SceneManagerEntry } from '../types.js';
import type { SceneTreeState } from '../view-state.js';
import { matchesQuery } from './label.js';

export type VisibleRow = {
    entry: SceneManagerEntry;
    hasChildren: boolean;
    expanded: boolean;
};

export function buildVisibleRows(objects: SceneManagerEntry[], tree: SceneTreeState): VisibleRow[] {
    const query = tree.query.trim().toLowerCase();
    const childrenOf = new Map<string, SceneManagerEntry[]>();
    for (const entry of objects) {
        const key = entry.parentId || '';
        if (!childrenOf.has(key)) childrenOf.set(key, []);
        childrenOf.get(key)!.push(entry);
    }

    const rows: VisibleRow[] = [];
    const walk = (parentId: string) => {
        for (const entry of childrenOf.get(parentId) || []) {
            const children = childrenOf.get(entry.id) || [];
            const subtreeMatches = query ? subtreeHasMatch(entry, childrenOf, query) : true;
            if (!subtreeMatches) continue;

            const hasChildren = children.length > 0;
            // While filtering, containers open themselves so matching descendants stay reachable.
            const expanded = hasChildren && (!!query || tree.expandedIds.has(entry.id));
            rows.push({ entry, hasChildren, expanded });
            if (expanded) walk(entry.id);
        }
    };
    walk('');
    return rows;
}

function subtreeHasMatch(
    entry: SceneManagerEntry,
    childrenOf: Map<string, SceneManagerEntry[]>,
    query: string
): boolean {
    if (matchesQuery(entry, query)) return true;
    return (childrenOf.get(entry.id) || []).some((child) => subtreeHasMatch(child, childrenOf, query));
}
