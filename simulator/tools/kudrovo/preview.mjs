export function preview(plan) {
    const path = (lines) =>
        lines
            .map((line) =>
                line.map(([x, y], i) => (i ? 'L' : 'M') + Math.round(x / 10) + ' ' + Math.round(-y / 10)).join('')
            )
            .join('');
    const roads = plan.roads.filter((r) => !r.path && r.width >= 7).flatMap((r) => r.lines);
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-138 -240 276 480"><path fill="#abbc9c" d="' +
        path(plan.extent) +
        'Z"/><path fill="none" stroke="#e9eee2" stroke-width="1.7" d="' +
        path(roads) +
        '"/><path fill="none" stroke="#457e94" stroke-width="3" d="' +
        path(plan.water.filter((w) => w.kind === 'river').flatMap((w) => w.lines ?? [])) +
        '"/></svg>'
    );
}
