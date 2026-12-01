import { resolveStorefronts } from '../tools/kudrovo/storefront-anchors.mjs';

const ring = (a,b,c,d) => [[a,b],[c,b],[c,d],[a,d],[a,b]];
const house = (id,a,b,c,d) => ({id,kind:'apartments',rings:[ring(a,b,c,d)]});
const site = (osm,x,y,extra={}) => ({osm,kind:'convenience',name:osm,point:[x,y],...extra});

test('preserves actual neighbours and keeps adjacent collection points on disjoint wall spans', () => {
    const plan = {buildings:[house('A',0,0,40,12), house('B',0,13,40,25)]};
    const stores = [site('n1',9,.5,{brand:'ozon',source:'operator',address:'12'}),
        site('n2',9.5,.6,{brand:'wildberries'}), site('n3',9,.5,{brand:'ozon',name:'Ozon'})];
    const fronts = resolveStorefronts(plan, stores);
    expect(fronts).toEqual(resolveStorefronts(plan, [...stores].reverse()));
    expect(fronts).toHaveLength(2);
    expect(fronts.every(f=> f.building==='A' && f.point[1] < 0 && Math.abs(f.angle) < .001)).toBe(true);
    expect(Math.abs(fronts[0].point[0]-fronts[1].point[0])).toBeGreaterThan((fronts[0].width+fronts[1].width)/2+.25);
    expect(fronts[0]).toMatchObject({source:'operator',address:'12',brand:'ozon'});
});

test('rejects interior mall counters and ambiguous standalone POIs; an address identifies a plaque', () => {
    const plan = {buildings:[house('mall',0,0,80,60),house('other',0,66,80,85)],
        roads:[{kind:'residential',lines:[[[0,-5],[80,-5]]]}]};
    const fronts = resolveStorefronts(plan,[site('cafe',40,29),site('unknown',25,63),
        site('named',40,29,{building:'mall',addressOnly:true})]);
    expect(fronts).toHaveLength(1);
    expect(fronts[0]).toMatchObject({osm:'named',building:'mall',display:'plaque'});
    expect(fronts[0].point[1]).toBeLessThan(0);
});

test('fits panels to a real ground wall and excludes shared walls and raised sections', () => {
    const base=house('A',0,0,40,12);
    base.base = [ring(0,0,20,12)];
    base.sections=[{part:'raised',rings:[ring(20,0,40,12)]}];
    const plan={buildings:[base,house('B',0,-10,20,0)],
        parts:[{id:'raised',kind:'part',height:12,minHeight:4}]};
    const results=resolveStorefronts(plan,[site('inside',9,1,{building:'A'}),site('under',34,1,{building:'A'})]);
    expect(results).toHaveLength(1);
    expect(results[0].osm).toBe('under');
    expect(results[0].point[0]).toBeCloseTo(20.18,1);
});
