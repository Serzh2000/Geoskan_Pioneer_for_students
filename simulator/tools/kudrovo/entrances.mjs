const housing = new Set(['apartments', 'residential', 'dormitory', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow']);
const confirmed = new Set(['staircase', 'home']);

/** Snapshot nodes are used only during conversion. The plan carries counts, including a deduplicated town total. */
export function residentialEntranceCounts(plan, linkedNodes, entranceTypes) {
    const homeStyles = new Set(plan.facadeStyles.filter(style => style.family === 'home').map(style => style.id));
    const counted = new Set(), tagCounts = new Map();
    for (const building of plan.buildings) {
        if (!housing.has(building.kind) && !(building.kind === 'yes' && homeStyles.has(building.style))) continue;
        let residential = 0;
        for (const node of linkedNodes.get(building.id) ?? []) {
            const type = entranceTypes.get(node);
            if (confirmed.has(type)) residential++;
            if (!counted.has(node)) {
                tagCounts.set(type, (tagCounts.get(type) ?? 0) + 1);
                counted.add(node);
            }
        }
        if (residential) building.residentialEntrances = residential;
    }
    return { total: counted.size, tags: Object.fromEntries(tagCounts) };
}
