const fs = require('node:fs');
process.chdir(__dirname);
const read = name => JSON.parse(fs.readFileSync(name, 'utf8').replace(/^\uFEFF/,''));
const batch = read('reports.json');
const xy = ([lon,lat]) => [Math.round((lon+71.22)*73700),Math.round((42.616-lat)*100000)];
const path = a => a.map(xy).flat();
const data = {towns:{},water:[],roads:{},places:{},names:{}};
const title = name => name.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
for(const {attributes:{TOWN,TOWN_ID:id},geometry} of read('localtowns.json').features){
  data.towns[id]={name:title(TOWN),rings:geometry.rings.map(path)};
  data.places[id]={};
  const groups = {},names = data.names[id]={};
  for (const {attributes:{STREETNAME:name,CLASS:level},geometry} of read('localroads-'+id+'-0.json').features){
    const layer=level>0 && level<4?1:level===4?2:3;
    const roads = groups[layer] ||= [];
    for(const p of geometry.paths){
      const line=path(p);
      roads.push(line);
      const named = name && !/^(RAMP|EXIT|UNNAMED|INTERSTATE)/.test(name);
      (names[layer] ||= []).push(named?name:null);
      if (named) (data.places[id][name] ||= []).push(line);
    }
  }
  data.roads[id]=groups;
}
const center = lines => {
  const a = lines.flat(), pts=[];
  for(let i=0;i<a.length;i+=2) pts.push([a[i],a[i+1]]);
  const mid = [0,1].map(n=>{const values=pts.map(x=>x[n]);return (Math.min(...values)+Math.max(...values))/2});
  const dist = ([x,y]) => Math.hypot(x-mid[0],y-mid[1]);
  if (pts.length===2) return mid.map(Math.round);
  return pts.sort((x,y)=>dist(x)-dist(y))[0];
};
for(const dict of Object.values(data.places)){
  for(const key of Object.keys(dict)) dict[key]=center(dict[key]);
}
for(const {attributes:{NAME},geometry} of read('localwater.json').features){
  for (const ring of geometry.rings){
    const line=path(ring);
    if(line.length>22 || NAME) data.water.push(line);
    if(NAME === 'Martins Pond' || NAME === 'Pillings Pond'){
      const [x,y]=center([line]);
      if(x>=0 && x<=17400 && y>=0 && y<=11800) data.places[NAME==='Martins Pond'?213:164][NAME.toUpperCase()]=[x,y];
    }
  }
}
// Each pair is matched within its own town. Reading and Lynnfield both
// have a Summer and a Walnut, with different street suffixes and reports.
function vertices(id,street){
  const points=[];
  for(const [level,lines] of Object.entries(data.roads[id])){
    lines.forEach((line,i)=>{
      if(data.names[id][level][i]===street)
        for(let j=0;j<line.length;j+=2)points.push(line.slice(j,j+2));
    });
  }
  return points;
}
for(const [id,key] of batch.reports){
  if(!key.includes('|'))continue;
  const [a,b]=key.split('|'), matches=new Set(vertices(id,b).map(String));
  const joint=vertices(id,a).find(p=>matches.has(String(p)));
  if(!joint)throw Error('No common point for '+id+' '+key);
  data.places[id][key]=joint;
}
// Neighborhood reference only. Grant Road is a separate location.
data.places[164]['THE GRANT']=data.places[164]['GREY LANE'];
// Keep the original signal locations on Ash and Main. Only the planned
// shutdown pins and highlights belong on the southern sections of those roads.
const outage=batch.plannedOutage;
if(outage){
  const id=outage.town;
  data.places[id]['READING WOODS']=data.places[id]['JACOB WAY'];
  const roads=Object.entries(data.roads[id]).flatMap(([level,lines])=>
    lines.map((line,i)=>({name:data.names[id][level][i],line})));
  const scheduled=batch.reports.filter(r=>r[0]===id&&r[3]==='scheduled');
  // The Recap graphic provides context, not additional outage reports.
  // Use our local roads for the drawing, keeping these names out of the pin list.
  for(const name of outage.recap?.sideRoads||[]){
    if(!data.places[id][name]||scheduled.some(r=>r[1]===name))throw Error('Check side street '+name);
  }
  for(const [key,limit] of Object.entries(outage.limits)){
    const row=scheduled.find(r=>r[1]===key);
    if(!row)throw Error('Missing planned outage on '+key);
    if(limit.pointOnly)continue;
    if(limit.streets){
      limit.lines=limit.streets.flatMap(name=>{
        const lines=roads.filter(r=>r.name===name).map(r=>r.line);
        if(!lines.length)throw Error('Missing street for '+key+': '+name);
        return lines;
      });
      continue;
    }
    const points=vertices(id,key);
    function crossing(street){
      const other=new Set(vertices(id,street).map(String));
      const point=points.find(pt=>other.has(String(pt)));
      if(!point)throw Error('Missing crossing of '+key+' and '+street);
      return point[limit.axis];
    }
    // These sections run east along Summer and south along Ash and Main.
    // MassDOT splits them at the intersections and clips them at town lines.
    const from=crossing(limit.from);
    const to=limit.to?crossing(limit.to):Math.max(...points.map(pt=>pt[limit.axis]));
    limit.lines=roads.filter(r=>r.name===key).map(r=>r.line).filter(line=>
      [line[limit.axis],line.at(limit.axis-2)].every(v=>v>=from&&v<=to));
    const ends=limit.lines.flatMap(line=>[line[limit.axis],line.at(limit.axis-2)]);
    if(!ends.includes(from)||!ends.includes(to))throw Error('Incomplete planned section on '+key);
    row[6]='';
    row[7]=center(limit.lines);
  }
  // RMLD included side streets without naming them. Surface the notice
  // when a visitor looks up a connecting road, without creating outage pins.
  outage.connections={};
  for(const street of ['SUMMER AVENUE','WALNUT STREET','HOPKINS STREET']){
    const paths=outage.limits[street]?.lines||roads.filter(r=>r.name===street).map(r=>r.line);
    const points=new Set();
    for(const path of paths)for(let i=0;i<path.length;i+=2)points.add(String(path.slice(i,i+2)));
    for(const {name,line} of roads){
      if(!name||scheduled.some(row=>row[1]===name))continue;
      if(points.has(String(line.slice(0,2)))||points.has(String(line.slice(-2))))outage.connections[name]=street;
    }
  }
}
// RMLD identifies only one block of Shawsheen. Find its actual end
// intersections in the road data, rather than marking the whole avenue.
const shawsheen=Object.entries(data.roads[342]).flatMap(([level,lines])=>
  lines.filter((line,i)=>data.names[342][level][i]==='SHAWSHEEN AVENUE'));
const ends=['CUSHING DRIVE','WILTON DRIVE'].map(street=>new Set(vertices(342,street).map(String)));
const block=shawsheen.find(line=>ends.every(set=>set.has(String(line.slice(0,2)))||set.has(String(line.slice(-2)))));
if(!block)throw Error('Missing Shawsheen block');
// Lynnfield calls the northern corridor North Main. There is no defined
// southern limit in the post, so use a reference point without a line.
const northMain=vertices(164,'MAIN STREET').filter(([,y])=>y<6200).flat();
if(!northMain.length)throw Error('Missing North Main Street reference');
for(const area of batch.crewPlan?.areas||[]){
  for(const key of area.keys){
    const town=area.mapTown??area.town;
    const matches=batch.reports.filter(([id,road])=>id===town&&road===key);
    if(matches.length!==1)throw Error('Expected one pin for '+town+' '+key);
    if(town===342&&key==='SHAWSHEEN AVENUE'){
      area.segment=block;
      data.places[town][key]=center([block]);
    }
    if(town===164&&key==='MAIN STREET'){
      area.pointOnly=true;
      data.places[town][key]=center([northMain]);
    }
  }
}
batch.reports.forEach(([town,key])=>{ if(!data.places[town][key]) throw new Error(key); });
console.log('Street and landmark entries', Object.values(data.places).reduce((n,d)=>n+Object.keys(d).length,0));
const inline = obj => JSON.stringify(obj).replaceAll('<','\\u003c');
const compile=name=>fs.readFileSync(name,'utf8')
  .replace('@@MAP_JS@@',()=>fs.readFileSync('map.js','utf8'))
  .replace('@@GEOGRAPHY@@',()=>inline(data)).replace('@@BATCH@@',()=>inline(batch));
const source=compile('template.html').replace('@@EDITOR_JS@@',()=>fs.readFileSync('editor.js','utf8'));
fs.writeFileSync('../editor.html',source);
// Both local and hosted index pages contain just the map for visitors.
const visitorPage=compile('visitor.html').replace('@@VISITOR_JS@@',()=>fs.readFileSync('visitor.js','utf8'));
fs.writeFileSync('../index.html',visitorPage);
fs.mkdirSync('../publish',{recursive:true});
fs.writeFileSync('../publish/index.html',visitorPage);
const raw = visitorPage.replace(inline(batch),'@@NEXT@@');
fs.writeFileSync('../update.html',fs.readFileSync('review.html','utf8')
  .replace('@@THEME@@',()=>source.match(/<style>[\s\S]*?<\/style>/)[0])
  .replace('@@TEMPLATE@@',()=>inline(raw)));
