// Map coordinates and street lookup

// One local grid unit is about 1.11 meters. Keep the geographic anchor separate
// from the screen position of its badge when two reports are close together.
const geo = $('#geo');
const canvas = $('#map');
const context = canvas.getContext('2d');
const pretty = key =>
    key
        .toLowerCase()
        .replace(/\b[a-z]/g, v => v.toUpperCase())
        .replace('Old Towne Road', 'Olde Towne Road')
        .replace('Martins Landing', 'Martin’s Landing');
const streets = [];
const historyStack = [];

function crewAt(row) {
    return B.crewPlan?.areas.find(
        a => (a.mapTown ?? a.town) === +row.town && a.keys.includes(row.key)
    );
}

function focusAt(row) {
    return B.restoration?.areas.find(a => a.town === +row.town && a.keys.includes(row.key));
}

// Match the 2 PM circuit shutoff only to its restored street reports.
function afternoonAt(row) {
    const outage = B.afternoonOutage;
    if (row?.kind === 'restored' && outage?.town === +row.town) {
        return outage.limits[row.key];
    }
}

function areaRestored(town) {
    return B.restoration?.restoredTowns?.includes(+town);
}

function roadLimit(row) {
    // Main Street also has separate reports for signals and the 2 PM outage.
    if (row.kind === 'areaRestored' && +row.town === B.eveningOutage?.town) {
        return B.eveningOutage.limits[row.key] || crewAt(row);
    }
    if (row.kind === 'scheduled') {
        return B.plannedOutage?.limits[row.key];
    }
    return afternoonAt(row) || crewAt(row);
}

function wireHistory(row) {
    return !!B.pastWireReports?.some(a => a.town === +row.town && a.key === row.key);
}

const catalog = groupIDs.flatMap(town =>
    Object.entries(G.places[town])
        .filter(([key]) => !key.includes('|'))
        .map(([key, xy]) => ({ town: Number(town), key, xy, label: pretty(key) }))
);

function bounds(paths) {
    let l = Infinity;
    let t = Infinity;
    let r = -Infinity;
    let b = -Infinity;
    for (const a of paths) {
        for (let i = 0; i < a.length; i += 2) {
            l = Math.min(l, a[i]);
            r = Math.max(r, a[i]);
            t = Math.min(t, a[i + 1]);
            b = Math.max(b, a[i + 1]);
        }
    }
    return { l, t, r, b };
}

const extent = { all: bounds(Object.values(G.towns).flatMap(t => t.rings)) };
for (const id of groupIDs) {
    extent[id] = bounds(G.towns[id].rings);
    for (const [k, paths] of Object.entries(G.roads[id])) {
        paths.forEach((line, i) => {
            const key = G.names[id][k][i];
            streets.push({
                key,
                town: +id,
                level: +k,
                line,
                ...bounds([line]),
                label: key ? pretty(key) : '',
            });
        });
    }
}
const lakes = G.water.map(line => ({ line, ...bounds([line]) }));

// Planned routes and nearby streets

// Keep the listed routes, the secondary source's side streets and the older
// point reports separate, even when they share the same street name.
const plannedRoutes = [];
const plannedEvent = B.plannedOutage;
const sideRoutes = [...(plannedEvent?.sideRoutes || [])];
const recapNames = new Set(plannedEvent?.recap?.sideRoads);

function recapMatch(row) {
    if (!plannedEvent || +row.town !== plannedEvent.town || row.kind) {
        return null;
    }
    if (recapNames.has(row.key)) {
        return 'side';
    }
    if (plannedEvent.limits['READING WOODS']?.streets?.includes(row.key)) {
        return 'woods';
    }
    return null;
}

if (plannedEvent) {
    const local = streets.filter(s => s.town === plannedEvent.town);
    for (const [town, key, , kind] of B.reports) {
        if (town !== plannedEvent.town || kind !== 'scheduled') {
            continue;
        }
        const lines =
            plannedEvent.limits[key]?.lines ||
            local.filter(s => s.key === key).map(s => s.line);
        plannedRoutes.push(...lines);
    }
    for (const s of local) {
        if (recapNames.has(s.key)) {
            sideRoutes.push(s.line);
        }
    }
}

// Camera position, zoom and coordinate transforms

let camera;
let focusPlace = null;
let pinsOnMap = [];
let edit = null;
let frame = 0;
const size = () => [geo.clientWidth, geo.clientHeight];
const selectedTown = () => (visitorMode ? 'all' : $('#town').value);

function fitCamera(id) {
    const { l, r, t, b } = extent[id];
    const [w, h] = size();
    if (visitorMode) {
        const top = h < 370 ? 32 : w < 1120 ? 70 : 24;
        const bottom = h < 370 ? 54 : 78;
        const z = Math.min((w - 32) / (r - l), Math.max(90, h - top - bottom) / (b - t));
        return { x: (l + r) / 2, y: (b + t) / 2 + (bottom - top) / (2 * z), z };
    }
    const margins = w < 520 ? 36 : 60;
    return {
        x: (l + r) / 2,
        y: (b + t) / 2,
        z: Math.min((w - margins) / (r - l), (h - 56) / (b - t)),
    };
}

function clampCamera() {
    const min = fitCamera('all').z;
    camera.z = clip(camera.z, min, 3.6);
    const { x, y, z } = fitCamera('all');
    const port = 1 - min / camera.z;
    if (camera.z <= z * 1.001) {
        camera.x = x;
        camera.y = y;
        return;
    }
    camera.x = clip(camera.x, x - port * 9650, x + port * 9650);
    camera.y = clip(camera.y, y - port * 6800, y + port * (camera.planned ? 9300 : 6800));
}

function project([a, b]) {
    return [
        (a - camera.x) * camera.z + geo.clientWidth / 2,
        (b - camera.y) * camera.z + geo.clientHeight / 2,
    ];
}

function unproject(a, b) {
    return [
        (a - geo.clientWidth / 2) / camera.z + camera.x,
        (b - geo.clientHeight / 2) / camera.z + camera.y,
    ];
}

function inFrame(xy) {
    const [x, y] = project(xy);
    return x >= 0 && x < geo.clientWidth && y >= 0 && y < geo.clientHeight;
}

function refresh() {
    if (!frame) {
        frame = requestAnimationFrame(() => {
            frame = 0;
            draw();
        });
    }
}

function zoomBy(factor, x = geo.clientWidth / 2, y = geo.clientHeight / 2) {
    const before = unproject(x, y);
    camera.z = clip(camera.z * factor, fitCamera('all').z, 3.6);
    const after = unproject(x, y);
    camera.x += before[0] - after[0];
    camera.y += before[1] - after[1];
    clampCamera();
    refresh();
}

function focusOn(row) {
    focusPlace = row;
    camera = {
        x: row.xy[0],
        y: row.xy[1],
        z: Math.max(camera?.z || 0, Math.min(0.78, Math.max(0.38, geo.clientWidth / 1340))),
    };
    draw();
}

function home() {
    if (visitorMode) {
        dismiss(false);
    }
    camera = fitCamera(selectedTown());
    focusPlace = null;
    $('#search').value = '';
    $('#results').hidden = true;
}

function resetView() {
    endEdit();
    home();
    render();
}

// Mouse, keyboard and touch controls

if (!visitorMode) {
    $('#fit').onclick = () => {
        $('#town').value = 'all';
        filter = 'All places';
        resetView();
    };
}
$('#home').onclick = () => {
    home();
    draw();
};
$('#plus').onclick = () => zoomBy(1.75);
$('#minus').onclick = () => zoomBy(1 / 1.75);

function pointer(e) {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
}

geo.addEventListener(
    'wheel',
    e => {
        if (e.target.closest('.controls')) {
            return;
        }
        e.preventDefault();
        zoomBy(
            Math.exp(-clip(e.deltaY * (e.deltaMode ? 16 : 1), -220, 220) * 0.0036),
            ...pointer(e)
        );
    },
    { passive: false }
);

canvas.ondblclick = e => {
    if (!edit) {
        zoomBy(2, ...pointer(e));
    }
};
canvas.onkeydown = e => {
    if (['+', '=', '-'].includes(e.key)) {
        zoomBy(e.key === '-' ? 0.625 : 1.6);
    } else if (e.key === 'Home') {
        home();
        draw();
    } else if (e.key.startsWith('Arrow')) {
        camera.x +=
            ((Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')) * 90) /
            camera.z;
        camera.y +=
            ((Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')) * 90) / camera.z;
        clampCamera();
        refresh();
    } else {
        return;
    }
    e.preventDefault();
};

const touches = new Map();
let startPoint = null;
let dragged = false;
let pressedPin = null;

function gesture() {
    const [a, b] = touches.values();
    return b
        ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])]
        : [...a, 0];
}

geo.onpointerdown = e => {
    if (e.button !== 0 || e.target.closest('.controls')) {
        return;
    }
    canvas.setPointerCapture(e.pointerId);
    const point = pointer(e);
    touches.set(e.pointerId, point);
    if (touches.size === 1) {
        dragged = false;
        startPoint = point;
        pressedPin = e.target.closest('.pin,.town-label');
    } else {
        dragged = true;
    }
};

canvas.onpointermove = e => {
    if (!touches.has(e.pointerId)) {
        return;
    }
    const [a, b, d] = gesture();
    const point = pointer(e);
    touches.set(e.pointerId, point);
    const [x, y, dist] = gesture();
    if (!dragged && Math.hypot(point[0] - startPoint[0], point[1] - startPoint[1]) < 4) {
        return;
    }
    dragged = true;
    geo.classList.add('dragging');
    camera.x -= (x - a) / camera.z;
    camera.y -= (y - b) / camera.z;
    if (d > 0 && dist > 0) {
        zoomBy(dist / d, x, y);
    }
    clampCamera();
    refresh();
};

function release(e) {
    if (!touches.delete(e.pointerId)) {
        return;
    }
    if (!touches.size) {
        geo.classList.remove('dragging');
        if (e.type === 'pointerup' && !dragged) {
            if (pressedPin) {
                pressedPin.click();
            } else if (edit) {
                placeAt(unproject(...pointer(e)));
            } else if (visitorMode) {
                dismiss();
            } else {
                focusPlace = null;
                refresh();
            }
        }
    }
}

canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;

// Map rendering

/** Draw the visible layers, then reserve space for interactive pins before street names. */
function draw(exporting = false) {
    const [w, h] = size();
    if (!w || !h) {
        return;
    }
    if (!camera) {
        home();
    }
    clampCamera();

    const view = mapViewport(w, h);
    drawBaseMap(view);

    const layout = labelLayout(view);
    drawTownLabels(view, layout);
    drawReportPins(view, layout, exporting);
    drawSelection(view, layout);
    if (view.detail) {
        streetLabels(view, layout);
    }

    updateScale(view.z);
}

function mapViewport(w, h) {
    const d = Math.min(devicePixelRatio || 1, 3);
    const c = context;
    const z = camera.z;
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
        canvas.width = Math.round(w * d);
        canvas.height = Math.round(h * d);
    }
    c.setTransform(d, 0, 0, d, 0, 0);

    const left = camera.x - w / (2 * z);
    const top = camera.y - h / (2 * z);
    const right = left + w / z;
    const bottom = top + h / z;
    const X = a => (a - left) * z;
    const Y = b => (b - top) * z;
    const onMap = s => s.r >= left && s.l <= right && s.b >= top && s.t <= bottom;
    const visible = streets.filter(onMap);
    const town = selectedTown();
    const detail = z >= 0.13 || (camera.planned && z >= 0.065);

    const target = edit?.at || focusPlace;
    const overview = visitorMode && camera.planned && !target;

    return { c, w, h, z, X, Y, onMap, visible, town, detail, target, overview };
}

function drawBaseMap(view) {
    const { c, w, h, z, X, Y, onMap, visible, town, detail, target, overview } = view;

    const trace = a => {
        c.moveTo(X(a[0]), Y(a[1]));
        for (let i = 2; i < a.length; i += 2) {
            c.lineTo(X(a[i]), Y(a[i + 1]));
        }
    };
    const path = lines => {
        c.beginPath();
        lines.forEach(trace);
    };

    // Clip roads and water to the town boundaries.

    c.fillStyle = '#e6edf0';
    c.fillRect(0, 0, w, h);
    for (const id of groupIDs) {
        path(G.towns[id].rings);
        c.fillStyle =
            town !== 'all' && id !== town ? '#e8eeee' : detail ? '#edf0e9' : '#fdfcf6';
        c.fill('evenodd');
    }

    c.save();
    path(Object.values(G.towns).flatMap(t => t.rings));
    c.clip();
    c.beginPath();
    for (const area of lakes) {
        if (onMap(area)) {
            trace(area.line);
        }
    }
    c.fillStyle = '#b2d9e9';
    c.fill('evenodd');
    c.lineCap = 'round';
    c.lineJoin = 'round';

    const plan = target?.kind && roadLimit(target);
    if (overview && detail) {
        // A soft corridor around the roads avoids drawing an exact circuit boundary.
        path([...plannedRoutes, ...sideRoutes]);
        c.strokeStyle = '#92429424';
        c.lineWidth = clip(z * 112, 10, 180);
        c.stroke();
    }

    // Draw minor streets before the wider main roads.

    for (const layer of [3, 2, 1]) {
        c.beginPath();
        for (const s of visible) {
            if (s.level === layer) {
                trace(s.line);
            }
        }
        if (detail) {
            const roadWidth = [0, 12, 8, 5][layer] * clip(z ** 0.56, 0.32, 2.15);
            c.lineWidth = roadWidth + 1.6;
            c.strokeStyle = ['', '#d8bf8c', '#bbcac9', '#cad4d1'][layer];
            c.stroke();
            c.lineWidth = roadWidth;
            c.strokeStyle = layer === 1 ? '#ffdf9e' : '#fff';
            c.stroke();
        } else {
            c.strokeStyle = ['', '#a2b8be', '#c1d0d1', '#d8e0de'][layer];
            c.lineWidth = [0, 1.6, 1, 0.7][layer] * clip(z / 0.055, 1, 1.7);
            c.stroke();
        }
    }

    if (overview && detail) {
        path(sideRoutes);
        c.lineWidth = clip(7 * z, 1.5, 7);
        c.strokeStyle = '#b25887';
        c.stroke();
        path(plannedRoutes);
        c.lineWidth = clip(15 * z, 3.3, 13);
        c.strokeStyle = '#7440ae';
        c.stroke();
    }

    if (target && detail && !plan?.pointOnly) {
        const keys = target.key.split('|');
        c.beginPath();
        if (plan?.lines) {
            plan.lines.forEach(trace);
        } else if (plan?.segment) {
            trace(plan.segment);
        } else {
            for (const s of visible) {
                if (s.town === +target.town && keys.includes(s.key)) {
                    trace(s.line);
                }
            }
        }
        c.lineWidth = clip(9 * z, 4.5, 13);
        c.strokeStyle =
            target.kind === 'scheduled'
                ? '#7440ae'
                : recapMatch(target)
                  ? '#b25887'
                  : afternoonAt(target) || target.kind === 'areaRestored'
                    ? '#10775b'
                    : '#118897';
        c.stroke();
    }

    c.restore();
    c.setLineDash([5, 4]);
    c.lineWidth = 1.25;
    c.strokeStyle = '#78969d';
    for (const town of Object.values(G.towns)) {
        path(town.rings);
        c.stroke();
    }
    c.setLineDash([]);
}

// Town labels and reserved screen space

function labelLayout({ c, w, h }) {
    const occupied = visitorMode
        ? overlayBounds()
        : [
              [w - 56, 2, w, 148],
              [0, h - 38, 126, h],
          ];

    function free(x, y, b, a, margin = 2) {
        return (
            x - b >= margin &&
            x + b <= w - margin &&
            y - a >= margin &&
            y + a <= h - margin &&
            !occupied.some(
                ([l, t, r, d]) => x + b > l && x - b < r && y + a > t && y - a < d
            )
        );
    }

    function reserve(x, y, b, a) {
        occupied.push([x - b, y - a, x + b, y + a]);
    }

    function label(text, x, y, font, color, angle = 0) {
        c.save();
        c.translate(x, y);
        c.rotate(angle);
        c.font = font;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineJoin = 'round';
        c.lineWidth = 3.6;
        c.strokeStyle = 'rgba(255,255,255,.94)';
        c.strokeText(text, 0, 0);
        c.fillStyle = color;
        c.fillText(text, 0, 0);
        c.restore();
    }

    const pins = $('#pins');
    pins.replaceChildren();
    pinsOnMap = [];
    return { pins, occupied, free, reserve, label };
}

function drawTownLabels({ c, w, z, town, overview }, { pins, free, reserve, label }) {
    const centers =
        visitorMode && z < 0.034
            ? {
                  164: [14150, 11100],
                  213: [11600, 480],
                  246: [6880, 11360],
                  342: [3200, 2940],
              }
            : {
                  164: [12100, 7300],
                  213: [11100, 1610],
                  246: [8410, 10330],
                  342: [3250, 3700],
              };
    if (visitorMode) {
        $('#home').hidden = z <= fitCamera('all').z * 1.001 && !focusPlace;
    }

    if (z >= 0.3 || overview) {
        return;
    }

    for (const id of groupIDs) {
        if (town !== 'all' && id !== town) {
            continue;
        }
        const [x, y] = project(centers[id]);
        const font =
            'bold ' +
            (visitorMode ? (w < 490 || z < 0.034 ? 12 : 16) : w < 490 ? 11 : 14) +
            'px Segoe UI, Arial';
        const name = townName(id);
        c.font = font;
        const a = c.measureText(name).width / 2;
        if (!free(x, y, a, 9)) {
            continue;
        }
        if (visitorMode && B.townNotes?.[id]) {
            reserve(x, y, a, 12);
            pins.append(townLabel(id, x, y, font));
        } else {
            reserve(x, y, a, 10);
            label(name, x, y, font, '#153c49');
        }
    }
}

// Pin grouping and placement

function pinsForView(z, exporting) {
    // Keep the selected report and the planned outage close to their anchors
    // before placing the larger groups of historical reports.
    const priority = row => {
        if (row === focusPlace) {
            return 2;
        }
        return Number(visitorMode && row.kind === 'scheduled');
    };
    let ordered = shown.slice().sort((a, b) => priority(b) - priority(a));
    if (visitorMode) {
        if (camera.planned && !info.hidden) {
            ordered = scheduled;
        }
        // A large cluster can still fit at a low zoom on small screens.
        // Keep its pins separate until the visitor zooms out again.
        if (!camera.expandedAt || z < camera.expandedAt) {
            ordered = groupPins(ordered, z);
        }
    } else if (exporting !== true && z < 0.034 && shown.length > 16) {
        const groups = [];
        for (const row of ordered.filter(r => inFrame(r.xy))) {
            const group = groups.find(
                g =>
                    g[0].town === row.town &&
                    Math.hypot(g[0].xy[0] - row.xy[0], g[0].xy[1] - row.xy[1]) * z < 34
            );
            if (group) {
                group.push(row);
            } else {
                groups.push([row]);
            }
        }
        ordered = groups.map(members => {
            if (members.length === 1) {
                return members[0];
            }
            const xy = [0, 1].map(
                i => members.reduce((sum, m) => sum + m.xy[i], 0) / members.length
            );
            return { members, xy, town: members[0].town };
        });
    }
    if (!visitorMode) {
        $('#clusterTip').hidden = !ordered.some(r => r.members);
    }

    return ordered;
}

/** Search outward from the geographic anchor for an open spot. */
function pinPosition(sx, sy, radius, { w, h }, free) {
    let x = sx;
    let y = sy;
    // Leave enough room to spread the last few pins on a short landscape map.
    for (let k = 0; k < 32; k++) {
        const n = 1 + k * 8;
        for (let i = 0; i < n; i++) {
            const angle = (i * Math.PI * 2) / n;
            x = clip(sx + Math.cos(angle) * k * 7, radius + 3, w - radius - 3);
            y = clip(sy + Math.sin(angle) * k * 7, radius + 3, h - radius - 3);
            if (free(x, y, radius, radius)) {
                return [x, y];
            }
        }
    }
    return [x, y];
}

function drawReportPins(view, { pins, free, reserve }, exporting) {
    const { c, w, h, z, X, Y } = view;
    const radius = visitorMode ? (w < 355 ? 13 : 15) : w < 530 ? 14 : 16;
    const ordered = pinsForView(z, exporting);

    for (const r of ordered) {
        const color = r.members && !visitorMode ? '#173e4c' : tone(r);
        const sx = X(r.xy[0]);
        const sy = Y(r.xy[1]);
        if (sx < 0 || sx >= w || sy < 0 || sy >= h) {
            continue;
        }
        const [x, y] = pinPosition(sx, sy, radius, view, free);

        if (Math.hypot(x - sx, y - sy) > radius) {
            c.beginPath();
            c.moveTo(sx, sy);
            c.lineTo(x, y);
            c.lineWidth = 1.75;
            c.strokeStyle = color;
            c.stroke();
            c.beginPath();
            c.arc(sx, sy, 3, 0, Math.PI * 2);
            c.fillStyle = color;
            c.fill();
        }

        reserve(x, y, radius + 1, radius + 1);
        pinsOnMap.push({ x, y, r });
        const pin = visitorMode
            ? makePin(r)
            : helper('button', r.members ? '+' + r.members.length : r.id, 'pin');
        pin.style.left = x + 'px';
        pin.style.top = y + 'px';
        pin.style.setProperty('--tone', color);

        if (r.members) {
            pin.classList.add('cluster');
            pin.dataset.members = r.members.map(a => a.id).join(',');
            pin.title =
                'Zoom to ' +
                r.members.length +
                ' places in ' +
                townName(r.town) +
                (visitorMode ? ' · ' + categories[category(r)][0] : '');
            pin.setAttribute('aria-label', pin.title);
            pin.onclick = () => {
                const span = Math.max(
                    ...r.members.map(a => Math.hypot(a.xy[0] - r.xy[0], a.xy[1] - r.xy[1]))
                );
                if (visitorMode) {
                    dismiss(false);
                }
                camera = {
                    x: r.xy[0],
                    y: r.xy[1],
                    z: Math.min(0.68, Math.min(w - 90, h - 90) / Math.max(2 * span, 1)),
                };
                if (visitorMode) {
                    camera.expandedAt = camera.z;
                }
                focusPlace = null;
                draw();
            };
            pins.append(pin);
            continue;
        }

        pin.title = r.label + ' · ' + townName(r.town) + ' · ' + tag(r);
        pin.setAttribute('aria-label', pin.title);
        pin.dataset.id = r.id;
        pin.setAttribute('aria-pressed', String(r === current));
        pin.onclick = e => {
            if (e.detail === 0) {
                choose(r, true);
            }
        };
        pins.append(pin);
    }
}

// Selection details and distance scale

function drawSelection({ c, w, h, target }, { occupied, reserve }) {
    // Mark a street selected through search, even if it has no report.

    const popup = $('#callout');
    if (popup) {
        popup.hidden = true;
    }
    if (visitorMode && target && !target.kind && inFrame(target.xy)) {
        const [x, y] = project(target.xy);
        c.beginPath();
        c.arc(x, y, 7, 0, Math.PI * 2);
        c.fillStyle = '#0d7583';
        c.fill();
        c.lineWidth = 3;
        c.strokeStyle = 'white';
        c.stroke();
    }

    if (popup && target && inFrame(target.xy)) {
        const badge = pinsOnMap.find(p => p.r === target);
        const [x, y] = badge ? [badge.x, badge.y] : project(target.xy);
        if (!badge) {
            c.beginPath();
            c.arc(x, y, 8, 0, Math.PI * 2);
            c.fillStyle = '#0d7583';
            c.fill();
            c.lineWidth = 3;
            c.strokeStyle = 'white';
            c.stroke();
        }
        const sub = helper('span', target.kind ? tag(target) : townName(target.town));
        sub.style.color = target.kind ? tone(target) : '#216873';
        popup.replaceChildren(helper('b', target.label), sub);
        popup.hidden = false;
        const pw = popup.offsetWidth;
        const ph = popup.offsetHeight;
        const px = clip(x - pw / 2, 6, w - pw - 56);
        const py = clip(y > ph + 30 ? y - ph - 25 : y + 25, 5, h - ph - 6);
        if (
            !occupied.some(([l, t, r, b]) => px + pw > l && px < r && py + ph > t && py < b)
        ) {
            popup.style.left = px + 'px';
            popup.style.top = py + 'px';
            reserve(px + pw / 2, py + ph / 2, pw / 2 + 3, ph / 2 + 3);
        } else {
            popup.hidden = true;
        }
    }
}

function updateScale(z) {
    const ft =
        [25, 50, 100, 200, 500, 1000, 1320, 2640, 5280, 10560, 26400]
            .filter(f => (f * z) / 3.65 <= 97)
            .pop() || 25;
    $('#scale').style.width = (ft * z) / 3.65 + 'px';
    $('#scale').textContent = ft >= 1320 ? ft / 5280 + ' mi' : ft + ' ft';
    $('#minus').disabled = z <= fitCamera('all').z * 1.001;
    $('#plus').disabled = z >= 3.6;
}

// Street labels and collision detection

function streetLabels({ c, visible, z, X, Y, w, h, target }, { free, reserve, label }) {
    const candidates = [];
    const used = new Set();
    const abbrev = {
        Street: 'St',
        Road: 'Rd',
        Avenue: 'Ave',
        Terrace: 'Ter',
        Lane: 'Ln',
        Drive: 'Dr',
        Boulevard: 'Blvd',
        Court: 'Ct',
        Circle: 'Cir',
        Parkway: 'Pkwy',
    };
    const font = (z > 0.5 ? 12 : 11) + 'px Segoe UI, Arial';
    c.font = font;

    for (const road of visible) {
        if (!road.key) {
            continue;
        }
        const line = road.line;
        const text = road.label.replace(/\w+$/, t => abbrev[t] || t);
        const width = c.measureText(text).width;
        let length = 0;
        let points = [];
        for (let i = 0; i < line.length; i += 2) {
            const x = X(line[i]);
            const y = Y(line[i + 1]);
            if (i) {
                length += Math.hypot(x - X(line[i - 2]), y - Y(line[i - 1]));
            }
            points.push([x, y, length]);
        }
        if (length < width * 0.8) {
            continue;
        }
        const special =
            target &&
            road.town === Number(target.town) &&
            target.key.split('|').includes(road.key);

        candidates.push({
            text,
            width,
            length,
            points,
            rank: (special ? 0 : road.level) * 10000 - Math.min(600, length),
        });
    }
    candidates.sort((a, b) => a.rank - b.rank);
    for (const { text, width, length, points } of candidates) {
        if (used.has(text)) {
            continue;
        }
        for (const fraction of [0.5, 0.25, 0.75, 0.1, 0.9]) {
            const dist = fraction * length;
            const i = points.findIndex(p => p[2] >= dist);
            const [x0, y0, d0] = points[i - 1];
            const [x1, y1, d1] = points[i];
            const k = (dist - d0) / (d1 - d0);
            const x = x0 + k * (x1 - x0);
            const y = y0 + k * (y1 - y0);
            if (x < 0 || x > w || y < 0 || y > h) {
                continue;
            }
            let a = Math.atan2(y1 - y0, x1 - x0);
            if (a > Math.PI / 2) {
                a -= Math.PI;
            }
            if (a < -Math.PI / 2) {
                a += Math.PI;
            }
            const bx = (Math.abs(Math.cos(a)) * width) / 2 + 7;
            const by = (Math.abs(Math.sin(a)) * width) / 2 + 8;
            if (!free(x, y, bx, by)) {
                continue;
            }
            label(text, x, y, font, '#35565d', a);
            reserve(x, y, bx + 6, by + 4);
            used.add(text);
            break;
        }
    }
}
