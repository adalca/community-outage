const fs = require('node:fs');
process.chdir(__dirname);

// Read the local map layers and project coordinates onto the map grid.

const read = name => JSON.parse(fs.readFileSync(name, 'utf8').replace(/^\uFEFF/, ''));
const batch = read('reports.json');

const xy = ([lon, lat]) => [
    Math.round((lon + 71.22) * 73700),
    Math.round((42.616 - lat) * 100000),
];
const path = a => a.map(xy).flat();
const data = { towns: {}, water: [], roads: {}, places: {}, names: {} };
const title = name => name.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());

// Road geometry and street names by town

for (const {
    attributes: { TOWN, TOWN_ID: id },
    geometry,
} of read('localtowns.json').features) {
    data.towns[id] = { name: title(TOWN), rings: geometry.rings.map(path) };
    data.places[id] = {};
    const groups = {};
    const names = {};
    data.names[id] = names;

    for (const {
        attributes: { STREETNAME: name, CLASS: level },
        geometry,
    } of read('localroads-' + id + '-0.json').features) {
        const layer = level > 0 && level < 4 ? 1 : level === 4 ? 2 : 3;
        const roads = (groups[layer] ||= []);
        for (const p of geometry.paths) {
            const line = path(p);
            roads.push(line);
            const named = name && !/^(RAMP|EXIT|UNNAMED|INTERSTATE)/.test(name);
            (names[layer] ||= []).push(named ? name : null);
            if (named) {
                (data.places[id][name] ||= []).push(line);
            }
        }
    }
    data.roads[id] = groups;
}

// Choose a reference point on the road near the center of its bounds.

function center(lines) {
    const points = [];
    for (const line of lines) {
        for (let i = 0; i < line.length; i += 2) {
            points.push([line[i], line[i + 1]]);
        }
    }

    const midpoint = [0, 1].map(axis => {
        const values = points.map(point => point[axis]);
        return (Math.min(...values) + Math.max(...values)) / 2;
    });

    if (points.length === 2) {
        return midpoint.map(Math.round);
    }
    const distance = ([x, y]) => Math.hypot(x - midpoint[0], y - midpoint[1]);
    return points.sort((a, b) => distance(a) - distance(b))[0];
}

for (const dict of Object.values(data.places)) {
    for (const key of Object.keys(dict)) {
        dict[key] = center(dict[key]);
    }
}

// Water features and named ponds

for (const {
    attributes: { NAME },
    geometry,
} of read('localwater.json').features) {
    for (const ring of geometry.rings) {
        const line = path(ring);
        if (line.length > 22 || NAME) {
            data.water.push(line);
        }
        if (NAME === 'Martins Pond' || NAME === 'Pillings Pond') {
            const [x, y] = center([line]);
            if (x >= 0 && x <= 17400 && y >= 0 && y <= 11800) {
                data.places[NAME === 'Martins Pond' ? 213 : 164][NAME.toUpperCase()] = [
                    x,
                    y,
                ];
            }
        }
    }
}

// Street intersections

// Each pair is matched within its own town. Reading and Lynnfield both
// have a Summer and a Walnut, with different street suffixes and reports.
function vertices(id, street) {
    const points = [];
    for (const [level, lines] of Object.entries(data.roads[id])) {
        lines.forEach((line, i) => {
            if (data.names[id][level][i] === street) {
                for (let j = 0; j < line.length; j += 2) {
                    points.push(line.slice(j, j + 2));
                }
            }
        });
    }
    return points;
}
function intersection(id, street, crossStreet) {
    const matches = new Set(vertices(id, crossStreet).map(String));
    const joint = vertices(id, street).find(point => matches.has(String(point)));
    if (!joint) {
        throw Error('No common point for ' + id + ' ' + street + ' and ' + crossStreet);
    }
    return joint;
}

for (const [id, key] of batch.reports) {
    if (key.includes('|')) {
        data.places[id][key] = intersection(id, ...key.split('|'));
    }
}

// A crossing may be in the middle of a polyline. Follow the named street
// from junction to junction so the highlight stops at the two cross streets.
function streetSection(id, roads, street, { from, to }) {
    const start = String(intersection(id, street, from));
    const end = String(intersection(id, street, to));
    const neighbors = new Map();
    for (const { name, line } of roads) {
        if (name !== street) {
            continue;
        }
        let last;
        for (let i = 0; i < line.length; i += 2) {
            const point = String(line.slice(i, i + 2));
            if (!neighbors.has(point)) {
                neighbors.set(point, []);
            }
            if (last) {
                neighbors.get(last).push(point);
                neighbors.get(point).push(last);
            }
            last = point;
        }
    }

    const previous = new Map([[start, null]]);
    const queue = [start];
    for (const point of queue) {
        if (point === end) {
            const path = [];
            for (let step = end; step; step = previous.get(step)) {
                path.push(step.split(',').map(Number));
            }
            return path.reverse().flat();
        }
        for (const next of neighbors.get(point)) {
            if (!previous.has(next)) {
                previous.set(next, point);
                queue.push(next);
            }
        }
    }
    throw Error('Incomplete section on ' + street + ' from ' + from + ' to ' + to);
}

// Neighborhood reference only. Grant Road is a separate location.
data.places[164]['THE GRANT'] = data.places[164]['GREY LANE'];

// Planned outage routes

// Trace just the entrance of a possible side street. The alert gives no
// distance along these streets, so a full highlighted block would be misleading.
function sideStreetEntry(line, reverse) {
    const step = reverse ? -2 : 2;
    let i = reverse ? line.length - 2 : 0;
    const entry = line.slice(i, i + 2);
    let remaining = 100;

    for (i += step; i >= 0 && i < line.length && remaining > 0; i += step) {
        const x = line[i - step];
        const y = line[i - step + 1];
        const dx = line[i] - x;
        const dy = line[i + 1] - y;
        const length = Math.hypot(dx, dy);
        if (!length) {
            continue;
        }
        const scale = Math.min(1, remaining / length);
        entry.push(Math.round(x + scale * dx), Math.round(y + scale * dy));
        remaining -= length;
    }
    return entry;
}

// A restored area and a later shutoff can share the same street. Attach
// the route and the pin to the matching report, never to the entire street.
for (const [outage, kind] of [
    [batch.afternoonOutage, 'restored'],
    [batch.eveningOutage, 'areaRestored'],
    [batch.plannedOutage, 'scheduled'],
]) {
    if (!outage) {
        continue;
    }
    const id = outage.town;
    data.places[id]['READING WOODS'] = data.places[id]['JACOB WAY'];
    const roads = Object.entries(data.roads[id]).flatMap(([level, lines]) =>
        lines.map((line, i) => ({ name: data.names[id][level][i], line }))
    );
    const affected = batch.reports.filter(r => r[0] === id && r[3] === kind);

    // The Recap graphic provides context, not additional outage reports.
    // Use our local roads for the drawing, keeping these names out of the pin list.
    for (const name of outage.recap?.sideRoads || []) {
        if (!data.places[id][name] || affected.some(r => r[1] === name)) {
            throw Error('Check side street ' + name);
        }
    }

    for (const [key, limit] of Object.entries(outage.limits)) {
        const row = affected.find(r => r[1] === key);
        if (!row) {
            throw Error('Missing ' + kind + ' report on ' + key);
        }
        if (limit.pointOnly) {
            row[6] ||= '';
            row[7] = intersection(id, key, limit.at);
            continue;
        }
        if (limit.streets) {
            limit.lines = limit.streets.flatMap(name => {
                const lines = roads.filter(r => r.name === name).map(r => r.line);
                if (!lines.length) {
                    throw Error('Missing street for ' + key + ': ' + name);
                }
                return lines;
            });

            continue;
        }
        if (limit.from && limit.to) {
            limit.lines = [streetSection(id, roads, key, limit)];
            row[6] ||= '';
            row[7] = center(limit.lines);
        }
    }

    if (!outage.sideStreetSources) {
        continue;
    }

    // Only use intersections inside the named stretch. The streets that
    // define the endpoints are boundaries, not additional affected roads.
    outage.connections = {};
    outage.sideRoutes = [];
    for (const street of outage.sideStreetSources) {
        const limit = outage.limits[street];
        const points = new Set();
        for (const line of limit.lines) {
            for (let i = 0; i < line.length; i += 2) {
                points.add(String(line.slice(i, i + 2)));
            }
        }
        for (const boundary of [limit.from, limit.to].filter(Boolean)) {
            for (const point of vertices(id, boundary)) {
                points.delete(String(point));
            }
        }

        for (const { name, line } of roads) {
            if (!name || affected.some(row => row[1] === name)) {
                continue;
            }
            for (const reverse of [false, true]) {
                const end = reverse ? line.slice(-2) : line.slice(0, 2);
                if (points.has(String(end))) {
                    outage.connections[name] = street;
                    outage.sideRoutes.push(sideStreetEntry(line, reverse));
                }
            }
        }
    }
}

// Road segments and landmarks from earlier crew updates

// RMLD identifies only one block of Shawsheen. Find its actual end
// intersections in the road data, rather than marking the whole avenue.
const shawsheen = Object.entries(data.roads[342]).flatMap(([level, lines]) =>
    lines.filter((line, i) => data.names[342][level][i] === 'SHAWSHEEN AVENUE')
);
const ends = ['CUSHING DRIVE', 'WILTON DRIVE'].map(
    street => new Set(vertices(342, street).map(String))
);
const block = shawsheen.find(line =>
    ends.every(set => set.has(String(line.slice(0, 2))) || set.has(String(line.slice(-2))))
);
if (!block) {
    throw Error('Missing Shawsheen block');
}

// Lynnfield calls the northern corridor North Main. There is no defined
// southern limit in the post, so use a reference point without a line.
const northMain = vertices(164, 'MAIN STREET')
    .filter(([, y]) => y < 6200)
    .flat();
if (!northMain.length) {
    throw Error('Missing North Main Street reference');
}

for (const area of batch.crewPlan?.areas || []) {
    for (const key of area.keys) {
        const town = area.mapTown ?? area.town;
        const matches = batch.reports.filter(([id, road]) => id === town && road === key);
        if (matches.length !== 1) {
            throw Error('Expected one pin for ' + town + ' ' + key);
        }
        if (town === 342 && key === 'SHAWSHEEN AVENUE') {
            area.segment = block;
            data.places[town][key] = center([block]);
        }
        if (town === 164 && key === 'MAIN STREET') {
            area.pointOnly = true;
            data.places[town][key] = center([northMain]);
        }
    }
}

batch.reports.forEach(([town, key]) => {
    if (!data.places[town][key]) {
        throw new Error(key);
    }
});
console.log(
    'Street and landmark entries',
    Object.values(data.places).reduce((n, d) => n + Object.keys(d).length, 0)
);

// Embed data and scripts so each map also works offline.

const readSource = name => fs.readFileSync(name, 'utf8').trimEnd();

function indent(text, prefix) {
    return text
        .split('\n')
        .map(line => (line ? prefix + line : ''))
        .join('\n');
}

// Long paths contain alternating x and y coordinates. Keep pairs together
// without printing every coordinate on a line of its own.
function formatPath(array, spaces) {
    const points = array.match(/-?\d+/g);
    if (points.length <= 10) {
        return spaces + '[' + points.join(', ') + ']';
    }

    const lines = [];
    for (let i = 0; i < points.length; i += 10) {
        lines.push(spaces + '  ' + points.slice(i, i + 10).join(', '));
    }
    return spaces + '[\n' + lines.join(',\n') + '\n' + spaces + ']';
}

function inlineData(value) {
    const coordinates = /^( *)\[\n(?: +-?\d+,?\n)+ *\]/gm;
    const json = JSON.stringify(value, null, 2).replace(coordinates, formatPath);
    return json.replaceAll('<', '\\u003c');
}

function compile(template, sections) {
    let page = readSource(template);
    for (const [key, content] of Object.entries(sections)) {
        const marker = new RegExp('^( *)@@' + key + '@@$', 'm');
        if (!marker.test(page)) {
            throw new Error('Missing ' + key + ' in ' + template);
        }
        page = page.replace(marker, (_, spaces) => indent(content, spaces));
    }
    return page + '\n';
}

// Build the public page and the private editor from the same data.
const shared = {
    GEOGRAPHY: inlineData(data),
    BATCH: inlineData(batch),
    MAP_JS: readSource('map.js'),
};

const visitor = compile('visitor.html', {
    ...shared,
    VISITOR_JS: readSource('visitor.js'),
});
fs.mkdirSync('../publish', { recursive: true });
fs.writeFileSync('../index.html', visitor);
fs.writeFileSync('../publish/index.html', visitor);

const editor = compile('template.html', { ...shared, EDITOR_JS: readSource('editor.js') });
fs.writeFileSync('../editor.html', editor);

// The comment reviewer starts from a blank report batch.
const layout = compile('visitor.html', {
    ...shared,
    BATCH: '@@NEXT@@',
    VISITOR_JS: readSource('visitor.js'),
});

const theme = editor.match(/<style>[\s\S]*?<\/style>/)[0].replace(/^    /gm, '');
const streetIndex = {};
for (const [id, town] of Object.entries(data.towns)) {
    const streets = Object.keys(data.places[id]).filter(
        key => !key.includes('|') && key.length > 3
    );
    streetIndex[id] = { name: town.name, streets };
}

const review = compile('review.html', {
    STREET_INDEX: inlineData(streetIndex),
    THEME: theme,
    TEMPLATE: inlineData(layout.split('\n')),
});
fs.writeFileSync('../update.html', review);
