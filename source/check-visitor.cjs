const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
process.chdir(path.dirname(__dirname));
const app=pathToFileURL(path.resolve('publish/index.html')).href;
const {reports,townNotes,crewPlan}=require('./reports.json');
assert.equal(crewPlan.areas.filter(a=>a.tree).length,6);
assert.equal(crewPlan.areas.filter(a=>!a.tree).length,12);
assert.deepEqual(fs.readFileSync('index.html'),fs.readFileSync('publish/index.html'));
(async()=>{
  const b=await chromium.launch({channel:'chrome',headless:true});
  const errors=[];
  try{
    for(const [width,height] of [[1350,870],[390,844],[320,568],[844,390]]){
      const touch=width<500;
      const p=await b.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch,offline:true});
      p.setDefaultTimeout(15000);
      p.on('pageerror',e=>errors.push(e.message));
      p.on('request',req=>{if(req.url().startsWith('http'))errors.push(req.url())});
      await p.goto(app);
      await p.waitForFunction(()=>window.document.querySelectorAll('.pin').length);
      assert.match(await p.locator('#date').innerText(),/10:46 AM EST/);
      await p.screenshot({path:'source/simple-'+width+'.png'});
      assert.equal(await p.locator('#info:visible,aside,.filters,#add,#save').count(),0);
      assert.equal(await p.locator('button:visible:not(.pin):not(.town-label)').count(),2);
      const coverage=await p.evaluate(()=>{
        const problems=[];
        if(document.body.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight)problems.push('overflow');
        const hit=el=>{
          if(!el)return false;
          const box=el.getBoundingClientRect();
          return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('button')===el;
        };
        for(const row of shown){
          const clustered=[...document.querySelectorAll('.cluster')].find(el=>el.dataset.members.split(',').includes(String(row.id)));
          if(clustered){if(!hit(clustered))problems.push('Cluster covered '+row.id);clustered.click()}
          const pin=document.querySelector('.pin[data-id="'+row.id+'"]');
          if(!hit(pin))problems.push('Missing or covered '+row.id);
          if(pin){
            pin.click();
            if($('#note').textContent!==row.note||info.hidden||!hit($('.pin[aria-pressed=true]')))problems.push('Wrong selection '+row.id);
            const plan=crewAt(row);
            if(plan&&(!$('#plan').textContent.includes(plan.label)||!$('#status').textContent.includes(plan.tree?'Tree crew planned':'Repairs planned')))problems.push('Wrong crew plan '+row.id);
            if(row.kind==='wire'&&($('.safety').hidden||category(row)!=='wires'))problems.push('Missing wire warning '+row.id);
            $('#close').click();
          }
          if(clustered)$('#home').click();
        }
        return {problems,count:shown.length};
      });
      assert.deepEqual(coverage,{problems:[],count:reports.length});
      console.log(width,'All '+coverage.count+' locations reachable.');
      await p.reload();
      const activate=selector=>touch?p.locator(selector).tap():p.locator(selector).click();
      await activate('.pin[data-id="1"]');
      assert.equal(await p.locator('#note').innerText(),reports[0][4]);
      await p.screenshot({path:'source/detail-'+width+'.png'});
      await activate('#close');
      assert.equal(await p.locator('#home').isVisible(),false);
      const search=async q=>{
        await p.locator('#search').fill(q);
        await p.locator('#search').press('Enter');
      };
      await search('Edgewood');
      assert.equal(await p.locator('#note').innerText(),reports[7][4]);
      await p.keyboard.press('Escape');
      for (const [town,id] of [['Reading',246],['North Reading',213],['Wilmington',342],['Lynnfield',164]]){
        await search(town);
        assert.equal(await p.locator('#place').innerText(),town);
        assert.equal(await p.locator('#note').innerText(),townNotes[id].note);
        assert.equal(await p.locator('#source').innerText(),townNotes[id].source);
        const plan=await p.locator('#plan').innerText();
        assert.ok(plan.includes(crewPlan.notice));
        for(const area of crewPlan.areas.filter(a=>a.town===id))assert.ok(plan.includes(area.label));
        assert.ok(await p.locator('#home').isVisible());
        assert.equal(await p.locator('.pin[aria-pressed=true]').count(),0);
        await activate('#home');
        assert.ok(!await p.locator('#info').isVisible());
      }
      await activate('.town-label[aria-label="North Reading community update"]');
      assert.equal(await p.locator('#note').innerText(),townNotes[213].note);
      await p.screenshot({path:'source/town-'+width+'.png'});
      await activate('#home');
      for(const [q,expected] of [['Liberty Street','Bancroft & Liberty'],['Shawsheen Ave','Cushing and Wilton'],['Bates North Reading','Bates Avenue'],['Bates Wilmington','Bates Avenue'],['North Main Street Lynnfield','North Main Street'],['Lafayette Reading','Main Street at Lafayette'],['Elm at Orchard','Elm Street at Orchard'],['Oakdale Road','Oakdale Road area'],['Daventry','Daventry Court'],['Comeau Road','Comeau Road & Lakeside']]){
        await search(q);
        assert.ok((await p.locator('#plan').innerText()).includes(expected),q);
        if(q==='Shawsheen Ave')assert.ok(await p.evaluate(()=>crewAt(current).segment.length>4));
        if(q==='Comeau Road')assert.ok(await p.locator('.safety').isVisible());
        await activate('#home');
      }
      await search('Haverhill St Reading');
      assert.match(await p.locator('#note').innerText(),/5:26 AM on Dec 31/);
      assert.match(await p.locator('#source').innerText(),/Boston’s Wicked North Shore/);
      await activate('#home');
      for(const [q,label,status,fragment] of [
        ['Pine Ridge Rd Reading','Pine Ridge Road · Reading','Update requested','9:22 AM'],
        ['Sullivan Rd','Sullivan Road · North Reading','Update requested','9:10 AM'],
        ['Navillus Rd','Navillus Road · North Reading','Update requested','9:10 AM'],
        ['Westward Circle','Westward Circle · North Reading','Outage reported','Neither confirmed'],
        ['Heritage Lynnfield','Heritage Lane · Lynnfield','Outage reported','9:12 AM'],
        ['Grove St at Franklin St','Grove St & Franklin St · Reading','Outage reported','Town inferred'],
        ['Wells Rd','Wells Road · Reading','Cable damage reported','10:46 AM']
      ]){
        await search(q);
        assert.equal(await p.locator('#place').innerText(),label);
        assert.equal(await p.locator('#status').innerText(),status);
        assert.ok((await p.locator('#info').innerText()).includes(fragment),q);
        await activate('#home');
      }
      for(const [q,place,fragment] of [
        ['Applegate Ln','Apple Gate Lane · Reading','7:49 PM'],
        ['Deborah Dr','Deborah Drive · Reading','7:49 PM'],
        ['Marla Ln','Marla Lane · Reading','some homes'],
        ['Southwick Rd','Southwick Road · North Reading','Reply time unknown']
      ]){
        await search(q);
        assert.equal(await p.locator('#place').innerText(),place);
        assert.ok((await p.locator('#info').innerText()).includes(fragment));
        await activate('#home');
      }
      const zoom=()=>p.evaluate(()=>camera.z);
      const min=await zoom();
      await activate('#plus');
      await p.waitForFunction(z=>camera.z>z,min);
      await activate('#minus');
      await p.waitForFunction(z=>camera.z<=z*1.001,min);
      await p.close();
    }
    assert.deepEqual(errors,[]);
  }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
