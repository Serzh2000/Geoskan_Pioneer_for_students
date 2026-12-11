/** Exercise the public local review page. Saves real WebGL frames and comparable map timings. */
const {chromium}=require('playwright-core');
const {mkdir,writeFile}=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const sharp=require('sharp');

async function contactSheet(directory){
    const roles=[['dog','Выгул собаки'],['parcel','Курьер'],['worker','Уборка двора'],
        ['family','Семейная прогулка'],['phone','Телефон'],['bus_stop','Остановка']];
    const layers=[];
    for(const [index,[role,title]] of roles.entries()){
        const left=(index%3)*480,top=Math.floor(index/3)*338;
        const photo=await sharp(path.join(directory,'courtyard-'+role+'.png'))
            .extract({left:290,top:60,width:700,height:505}).resize(480,298,{fit:'cover'}).png().toBuffer();
        layers.push({input:photo,left,top});
        const label=Buffer.from('<svg width="480" height="40"><text x="16" y="27" font-family="Arial" font-size="20" fill="white">'+title+'</text></svg>');
        layers.push({input:label,left,top:top+298});
    }
    await sharp({create:{width:1440,height:676,channels:3,background:'#243330'}}).composite(layers).png()
        .toFile(path.join(directory,'courtyard-activities.png'));
}

async function recordActivities(page, directory){
    const video=await page.evaluate(async()=>{
        const input=document.getElementById('activity'),canvas=document.querySelector('canvas');
        const stream=canvas.captureStream(24), chunks=[];
        const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:2200000});
        const stopped=new Promise(resolve=>{recorder.onstop=resolve;});
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
        for(const role of ['dog','parcel','worker','crossing']){
            if(recorder.state==='recording')recorder.pause();
            input.value=role;input.dispatchEvent(new Event('change'));
            const end=performance.now()+15000;
            while(document.getElementById('status').dataset.focusReady!=='true' && performance.now()<end)await delay(50);
            if(recorder.state==='inactive')recorder.start();else recorder.resume();
            await delay(3000);
        }
        recorder.stop();await stopped;stream.getTracks().forEach(track=>track.stop());
        return await new Promise(resolve=>{
            const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(new Blob(chunks,{type:'video/webm'}));
        });
    });
    await writeFile(path.join(directory,'courtyard-in-motion.webm'),Buffer.from(video,'base64'));
}

async function main(){
    const base=process.env.SIMULATOR_URL || 'http://127.0.0.1:5188/';
    const output=process.env.PEOPLE_QA_DIR;
    if(output)await mkdir(output,{recursive:true});
    const browser=await chromium.launch({channel:'chrome',args:['--ignore-gpu-blocklist','--enable-unsafe-swiftshader','--enable-precise-memory-info']});
    try {
        for(const empty of [true,false]){
            const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});
            const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url());});
            const url=new URL('/pedestrians.html',base);
            url.searchParams.set('bench','1');
            if(empty)url.searchParams.set('empty','1');
            await page.goto(url.href,{waitUntil:'commit'});
            await page.waitForFunction(()=>document.querySelector('#status')?.dataset.benchmark,null,{timeout:240000});
            const metrics=JSON.parse(await page.locator('#status').getAttribute('data-benchmark'));
            const cdp=await page.context().newCDPSession(page);
            await cdp.send('HeapProfiler.collectGarbage');
            const heap=await cdp.send('Runtime.getHeapUsage');
            metrics.heapBytes=heap.usedSize;
            metrics.backingStorageBytes=heap.backingStorageSize;
            metrics.transferred=await page.evaluate(()=>{
                const entries=performance.getEntriesByType('resource');
                const bytes=items=>items.reduce((sum,r)=>sum+r.encodedBodySize,0);
                const people=entries.filter(r=>/\/(?:city-people-[^/]+|assets\/models\/people\/city)\//.test(new URL(r.name).pathname));
                return {resources:entries.length,bytes:bytes(entries),peopleFiles:people.length,peopleBytes:bytes(people)};
            });
            await cdp.detach();
            assert.equal(metrics.people,empty?0:30);assert.equal(metrics.activities,empty?0:10);
            assert.ok(metrics.fps>0 && metrics.triangles>1000);
            console.log(JSON.stringify(metrics));
            const prefix=empty?'courtyard-empty':'courtyard-30';
            if(output){
                await writeFile(path.join(output,prefix+'.json'),JSON.stringify(metrics,null,2));
                await page.screenshot({path:path.join(output,prefix+'.png')});
            }
            if(!empty){
                await page.getByRole('button',{name:'Пауза'}).click();
                const clock=await page.locator('#clock').textContent();
                for (const role of ['dog','parcel','worker','family','conversation','phone','bus_stop','crossing','run','walk']) {
                    await page.selectOption('#activity',role);
                    await page.waitForFunction(selected=>document.getElementById('activity').value===selected &&
                        document.getElementById('status').dataset.focusReady==='true',role,{timeout:30000})
                        .catch(error=>{throw new Error(role+': '+errors.join('\n'),{cause:error});});
                    if(output)await page.screenshot({path:path.join(output,'courtyard-'+role+'.png')});
                }
                assert.equal(await page.locator('#clock').textContent(),clock);
                if(output){
                    await contactSheet(output);
                    await page.selectOption('#activity','area');
                    await page.screenshot({path:path.join(output,'courtyard-area.png')});
                }
                await page.getByRole('button',{name:'Продолжить'}).click();
                await page.waitForFunction(t=>document.getElementById('clock').textContent!==t,clock);
                if(output && process.env.PEOPLE_VIDEO==='1')await recordActivities(page,output);
                await page.fill('#seed','1729');
                await page.getByRole('button',{name:'Открыть',exact:true}).click();
                await page.waitForURL('**/*seed=1729*');
                await page.locator('#review:visible').waitFor({timeout:60000});
            }
            assert.deepEqual(errors,[]);
            await page.close();
        }
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
