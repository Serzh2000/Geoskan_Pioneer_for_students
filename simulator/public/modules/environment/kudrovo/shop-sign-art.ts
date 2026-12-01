type ShopSign = { name?: string; brand?: string; kind: string; width: number };
type Brand = 'pyaterochka' | 'wildberries' | 'ozon';
type Canvas = CanvasRenderingContext2D;

const fronts = {
    pharmacy: ['#e5e7db', '#18654b', '#a7c7b1', 'АПТЕКА'],
    bakery: ['#584835', '#ffedca', '#c39861', 'ПЕКАРНЯ'],
    cafe: ['#384e47', '#f4e3bf', '#ae8b68', 'КАФЕ'],
    food: ['#773f38', '#fff1d2', '#be8c67', ''],
    grocery: ['#4f624c', '#f3edcd', '#a9b383', ''],
    service: ['#d4c7bc', '#443d47', '#926e78', ''],
    health: ['#dae7e8', '#376471', '#7ba8a5', ''],
    bank: ['#deded7', '#344b59', '#899ca4', ''],
    delivery: ['#42576c', '#f2f1e7', '#91a5a9', ''],
    neutral: ['#5b6769', '#f6f1e4', '#afb4ab', ''],
} as const;
type Style = keyof typeof fronts;

function brandOf(shop: ShopSign): Brand | undefined {
    if (['bank','atm','parcel_locker','vending_machine'].includes(shop.kind)) return;
    if (shop.brand === 'pyaterochka' || shop.brand === 'wildberries' || shop.brand === 'ozon') return shop.brand;
    const name = shop.name?.trim().toLowerCase();
    if (/^пят[её]рочка$/.test(name ?? '')) return 'pyaterochka';
    if (/^(wildberries|вайлдберриз|вб|wb)$/.test(name ?? '')) return 'wildberries';
    if (/^(ozon|озон)$/.test(name ?? '')) return 'ozon';
}

function styleOf(shop: ShopSign): Style {
    const kind = shop.kind, name = shop.name ?? '';
    if (kind === 'pharmacy') return 'pharmacy';
    if (kind === 'bakery' || /пекар|булочная|пироговый/i.test(name)) return 'bakery';
    if (kind === 'cafe' || kind === 'coffee' || /кофе|coffee/i.test(name)) return 'cafe';
    if (['fast_food','restaurant','bar','pub'].includes(kind)) return 'food';
    if (['supermarket','convenience','greengrocer','grocery','alcohol','beverages'].includes(kind)) return 'grocery';
    if (['hairdresser','beauty','dry_cleaning','laundry','tailor','shoe_repair','craft','optician'].includes(kind)) return 'service';
    if (['clinic','dentist','doctors'].includes(kind)) return 'health';
    if (kind === 'bank') return 'bank';
    if (['post_office','parcel_pickup','pickup','post_partner'].includes(kind)) return 'delivery';
    return 'neutral';
}

// Width classes keep a round logo round and a door roughly a metre wide on both small and shared walls.
const referenceWidth = (width: number) => Math.max(2, Math.min(7, Math.round(width)));
export function frontKey(shop: ShopSign) {
    const brand = brandOf(shop);
    return [brand ?? styleOf(shop), brand ? '' : shop.name ?? '', referenceWidth(shop.width)].join('|');
}

// WebGL2 guarantees a 2048-pixel texture in each direction. Keep common names at full resolution where possible.
export function shopAtlasLayout(count: number) {
    const columns = Math.max(1, Math.ceil(Math.sqrt(count / 2))), rows = Math.max(1, Math.ceil(count / columns));
    const width = Math.min(256, Math.floor(2048 / columns), 2 * Math.floor(2048 / rows));
    return { columns, rows, width, height: Math.floor(width / 2) };
}

function panel(c: Canvas, color: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = color; c.fillRect(x, y, w, h);
}
function type(c: Canvas, label: string, x: number, y: number, width: number, size: number, fill: string, family = '700 1px Arial') {
    c.font = family.replace('1px', size + 'px');
    const actual = c.measureText(label).width;
    if (!actual) return;
    c.save(); c.translate(x, y); c.scale(Math.min(1, width / actual), 1);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = fill; c.fillText(label, 0, 0); c.restore();
}
function disk(c: Canvas, x: number, y: number, r: number, fill: string) {
    c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.fillStyle = fill; c.fill();
}
function zebra(c: Canvas, x: number, y: number, w: number, h: number) {
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    panel(c,'#0349e6',x,y,w,h);
    c.fillStyle = '#ed147e';
    for (let i = -1; i < Math.ceil(w / (h * .72)) + 2; i++) {
        const a = x + i * h * .72;
        c.beginPath(); c.moveTo(a,y);
        c.bezierCurveTo(a+.12*h,y+.34*h,a-.53*h,y+.53*h,a-.47*h,y+h);
        c.lineTo(a-.25*h,y+h); c.bezierCurveTo(a-.27*h,y+.57*h,a+.42*h,y+.34*h,a+.31*h,y);
        c.closePath(); c.fill();
    }
    c.restore();
}

function brandedSign(c: Canvas, brand: Brand, w: number, doorX: number) {
    if (brand === 'pyaterochka') {
        panel(c,'#eae9de',0,0,w,31);
        const size = Math.min(23, w / 4.65), length = 4.25 * size, x = (w - length) / 2 + size / 2, y = 16;
        disk(c,x,y,size*.53,'#fff'); disk(c,x,y,size*.46,'#e52424');
        type(c,'5',x-.03*size,y+.035*size,size*.68,size*.92,'#fff','italic 800 1px Arial');
        c.save(); c.translate(x,y); c.scale(size,size);
        c.beginPath(); c.moveTo(-.09,-.22); c.bezierCurveTo(.03,-.57,.35,-.53,.39,-.52);
        c.bezierCurveTo(.31,-.27,.14,-.12,-.09,-.22); c.fillStyle='#008f3c'; c.fill(); c.restore();
        type(c,'Пятёрочка',x + 2.12 * size,y+1,3.15*size,.60*size,'#d71e24','bold 1px Arial');
        panel(c,'#098345',0,29,w,2);
        panel(c,'#078448',doorX-1,39,2,85);
    } else if (brand === 'wildberries') {
        panel(c,'#d3ceca',0,0,w,31);
        const length = Math.min(w * .86, 128);
        panel(c,'#665b62',(w-length)/2,15,length,2.2);
        type(c,'wildberries',w/2+.5,16.9,length,23,'#6a2854','bold 1px Arial');
        type(c,'wildberries',w/2,15.2,length,23,'#bd087d','bold 1px Arial');
        disk(c,doorX-4.9,71,4.6,'#cb087f'); type(c,'wb',doorX-4.9,71.3,7.8,5.5,'white');
    } else {
        panel(c,'#cccac4',0,0,w,31);
        const h = Math.min(20,w / 5.2), sign = h * 4.65, x = (w-sign)/2, y = 15.5-h/2;
        panel(c,'#5f5b62',x+.6,y+1.4,sign,h);
        zebra(c,x,y,sign,h);
        type(c,'OZON',w/2,y+h*.54,sign*.77,h*1.03,'#fff','italic 900 1px Arial');
        zebra(c,doorX-8.5,65,6,6);
    }
}

/** Paint in wall-space units. All names originate from the map, never from a generated shop-name list. */
export function drawShopfront(c: Canvas, shop: ShopSign, x: number, y: number, cw: number, ch: number) {
    const brand = brandOf(shop), style = styleOf(shop), [fascia, ink, accent, category] = fronts[style];
    const w = referenceWidth(shop.width) * 128 / 2.8, door = Math.min(44,w*.40), doorX = Math.max(9,w*.65-door*.28);
    c.save(); c.translate(x,y); c.scale(cw/w,ch/128); c.beginPath(); c.rect(0,0,w,128); c.clip();
    panel(c,'#a4a69e',0,0,w,128);
    const glass = c.createLinearGradient(0,31,w*.16,125);
    glass.addColorStop(0,'#50656b'); glass.addColorStop(.31,'#97aaa8'); glass.addColorStop(.55,'#788e91'); glass.addColorStop(1,'#506263');
    c.fillStyle=glass; c.fillRect(2,32,w-4,92);
    panel(c,'#475354',4,43,w-8,3);
    for (let a=8; a<w-5; a+=24) {
        panel(c,'rgba(239,231,202,.44)',a,49,13,1.3);
        panel(c,'rgba(218,229,223,.15)',a+3,60,8,12);
    }
    if (style === 'bakery' || style === 'cafe' || style === 'grocery' || brand === 'pyaterochka') {
        for (let a=6; a<doorX-2; a+=13) {
            panel(c,'#9b8872',a,96,10,7); panel(c,'#665f52',a-1,104,13,2);
        }
    }
    for (let a=3; a<w-1; a+=59) {
        if (a>doorX-2 && a<doorX+door+2) continue;
        panel(c,'#475358',a,32,1.7,92); panel(c,'#b7b9b2',a+1.6,32,1,92);
    }
    panel(c,'#767c78',0,120,w,8);
    panel(c,'#39464a',doorX,38,door,89);
    panel(c,'#879d9c',doorX+2,41,door-4,16);
    panel(c,'#718786',doorX+2,59,door-4,64);
    panel(c,'#9ca9a2',doorX+3,72,door-6,1.1);
    panel(c,'#c4c6bc',doorX+door-6,82,1.3,13);
    if (brand) brandedSign(c,brand,w,doorX);
    else {
        panel(c,fascia,0,0,w,31); panel(c,accent,0,28.5,w,2.5);
        const label = shop.name?.trim() || category;
        let left = 5;
        if (style === 'pharmacy') {
            const r = Math.min(10,w*.07), cx = 4+r, cy=14;
            panel(c,ink,cx-r,cy-r*.32,2*r,r*.64); panel(c,ink,cx-r*.32,cy-r,r*.64,2*r); left += r*2.4;
        }
        if (label) {
            const family = style==='bakery'||style==='cafe' ? 'bold 1px Georgia' : '700 1px Arial';
            const max = w-left-6, size = Math.min(21, Math.max(12,max/Math.max(1,label.length)*1.7));
            type(c,label,left+max/2,15,max,size,ink,family);
        }
    }
    panel(c,'rgba(30,37,35,.30)',0,31,w,1.8);
    c.restore();
}
