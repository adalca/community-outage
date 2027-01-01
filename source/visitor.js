// Report dates and source attribution

const date = $('#date');
const info = $('#info');
const key = $('#key');
const search = $('#search');
const results = $('#results');
const crewPlan = B.crewPlan;
const outage = B.plannedOutage;
const utility = B.utility;
const cases = utility?.cases || [];
const total = list => list.reduce((n, c) => n + c.count, 0);
const asOf = new Date(utility?.at || B.snapshot).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
    timeZoneName: 'short',
});
const restoration = B.restoration;

// Other streets near the same footprint get context, never a second case or pin.
function caseAt(row) {
    return cases.find(
        c =>
            !c.superseded &&
            c.town === +row.town &&
            (c.key === row.key ||
                c.key.split('|').includes(row.key) ||
                c.near.includes(row.key))
    );
}

const scheduled = shown.filter(r => r.kind === 'scheduled');
const planDay =
    crewPlan &&
    new Date(crewPlan.date + 'T12:00:00Z').toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'America/New_York',
    });
const bulletin =
    crewPlan &&
    (utility ? 'Earlier RMLD update · ' : 'RMLD · ') + planDay + ', ' + crewPlan.time;

if (outage) {
    date.dateTime = outage.start;
    const notice = helper('a', outage.headline + ' · ' + outage.window.split(', ').at(-1));
    notice.href = '#planned';
    notice.onclick = e => {
        e.preventDefault();
        chooseTown(outage.town, true);
    };
    date.append(notice);
} else {
    date.dateTime = B.latestReport || B.snapshot;
    date.append(
        (B.latestReport ? 'Latest mapped comment · ' : 'Updated ') +
            new Date(date.dateTime).toLocaleString('en-US', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'America/New_York',
                timeZoneName: 'short',
            })
    );
}

if (restoration) {
    const latest = new Date(B.latestReport).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'America/New_York',
        timeZoneName: 'short',
    });
    $('header p').replaceChildren(
        'This unofficial map combines RMLD’s ' + restoration.time + ' update with ',
        helper('strong', 'unverified community reports'),
        ' from Facebook and Reddit through ' + latest + '.'
    );
} else if (utility) {
    $('header p').replaceChildren(
        'This unofficial map combines ',
        link('RMLD’s ' + asOf + ' snapshot', utility.url),
        ' (' + total(cases) + ' customers out) with ',
        helper('strong', 'unverified community reports'),
        ' from Facebook and Reddit.'
    );
} else if (crewPlan) {
    $('header p').replaceChildren(
        'This unofficial map combines RMLD’s ' +
            crewPlan.time +
            ' update on ' +
            planDay +
            ', ' +
            crewPlan.date.slice(0, 4) +
            ' with ',
        helper('strong', 'unverified community reports'),
        ' from sites like Facebook and Reddit.'
    );
}

// Legend and pin styles

const categories = {
    scheduled: [
        'Planned',
        '#7440ae',
        '<circle cx="12" cy="12" r="9" stroke-width="2.3"/><path d="M12 6v6l4 ' +
            '2" stroke-width="2.3"/>',
    ],
    outage: [
        'Outage',
        '#cf432f',
        '<path d="M14 2 4.5 14H11l-1 8 9.5-12H13z" fill="currentColor"/>',
    ],
    repair: [
        'Repairs',
        '#af630c',
        '<path d="M14 5a6 6 0 0 1 5-1.8l-4.3 4.3 2 2 4.3-4.3a6 6 0 0 1-7.7 ' +
            '7.7L6 20.2a2 2 0 1 1-2.8-2.8l7.3-7.3A6 6 0 0 1 14 5Z" ' +
            'fill="currentColor"/>',
    ],
    restored: ['Power on', '#10775b', '<path d="m5 12 4.5 4.5L19 7" stroke-width="3"/>'],
    local: ['Reported back', '#14654f', '<path d="m4 12 5 5L20 6" stroke-width="2.4"/>'],
    wires: [
        'Wires',
        '#9f203f',
        '<path d="M11 4a1.15 1.15 0 0 1 2 0l9 15a1 1 0 0 1-1 1.5H3A1 1 0 0 1 2 ' +
            '19z" stroke-width="1.9"/><path d="M12 9v4.5M12 17h.01" ' +
            'stroke-width="2.3"/>',
    ],
    other: [
        'Other',
        '#536e81',
        '<path d="M8 8a4 4 0 1 1 6 3.45c-1.6.9-2 1.15-2 3M12 19h.01" ' +
            'stroke-width="2.7"/>',
    ],
};

const tags = {
    assigned: ['repair', 'Line crew assigned'],
    queued: ['repair', 'Awaiting crew'],
    unaffected: ['restored', 'No outage · RMLD'],
    remaining: ['repair', 'Partially restored · Repairs remain'],
    focus: ['repair', 'RMLD focus area · Power unknown'],
    active: ['outage', 'RMLD outage · Approximate area'],
    unknown: ['other', 'Earlier report · Power unknown'],
    planned: ['repair', 'Repairs planned · Tentative'],
    scheduled: ['scheduled', 'Planned outage · ' + outage?.window],
    out: ['outage', 'Outage in RMLD update'],
    reported: ['outage', 'Outage reported'],
    report: ['outage', 'Possible outage'],
    work: ['other', 'Earlier repair update'],
    tree: ['other', 'Earlier tree crew plan'],
    cleared: ['other', 'Tree removal reported · Power unknown'],
    back: ['local', 'Power back · Community report'],
    restored: ['restored', 'Restored · RMLD'],
    partial: ['other', 'Mostly restored · RMLD'],
    progress: ['repair', 'Work in progress'],
    evening: ['repair', 'Evening start planned'],
    enroute: ['repair', 'Crew en route'],
    complete: ['other', 'Work completed · Power unconfirmed'],
    blocked: ['other', 'Road blockage reported'],
    wire: ['wires', 'Wires reported'],
    mixed: ['other', 'Restoration unconfirmed'],
    ask: ['other', 'Update requested'],
    signal: ['other', 'Traffic signal outage'],
    reconnect: ['other', 'Reconnection requested'],
    damage: ['other', 'Cable damage reported'],
};

if (!crewPlan) {
    tags.partial = ['other', 'Mostly restored · Community report'];
}
const category = r => (r.members ? r.group : tags[r.kind][0]);
function tag(row) {
    const status = afternoonAt(row)
        ? 'Afternoon outage restored · ' + B.afternoonOutage.time
        : tags[row.kind][1];
    return status + (wireHistory(row) ? ' · Earlier wire report' : '');
}
const tone = r => categories[category(r)][1];

function symbol(el, group) {
    const [, color, icon] = categories[group];
    if (group === 'local') {
        el.classList.add('reported-back');
    }
    el.style.setProperty('--tone', color);
    el.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' +
        icon +
        '</svg>';
    return el;
}

for (const [group, [name]] of Object.entries(categories)) {
    if (!shown.some(r => category(r) === group)) {
        continue;
    }
    const item = helper('span', name);
    item.prepend(symbol(helper('span', '', 'symbol'), group));
    key.append(item);
}

function makePin(r) {
    const pin = helper('button', '', 'pin');
    if (!r.members || category(r) === 'local') {
        symbol(pin, category(r));
    }
    if (r.members) {
        pin.append(String(r.members.length));
    }
    if (wireHistory(r)) {
        pin.classList.add('wire-history');
    }
    return pin;
}

// Pin grouping and map overlays

// Only group like reports within the same town. A wire report always has its own pin.
function groupPins(rows, z) {
    const groups = [];
    const distance = geo.clientHeight < 370 ? 48 : 36;
    for (const row of rows) {
        if (!inFrame(row.xy)) {
            continue;
        }
        const nearby =
            z < 0.09 &&
            row.kind !== 'wire' &&
            row !== current &&
            !wireHistory(row) &&
            groups.find(
                ([first]) =>
                    first !== current &&
                    !wireHistory(first) &&
                    first.town === row.town &&
                    category(first) === category(row) &&
                    Math.hypot(first.xy[0] - row.xy[0], first.xy[1] - row.xy[1]) * z <
                        distance
            );
        if (nearby) {
            nearby.push(row);
        } else {
            groups.push([row]);
        }
    }
    return groups.map(members => {
        if (members.length === 1) {
            return members[0];
        }
        const xy = [0, 1].map(
            i => members.reduce((sum, m) => sum + m.xy[i], 0) / members.length
        );
        return { members, xy, town: members[0].town, group: category(members[0]) };
    });
}

function overlayBounds() {
    const box = geo.getBoundingClientRect();
    const overlays = [$('.locate'), $('.controls'), key, $('#scale'), $('.credit')];
    if (camera.planned) {
        overlays.push(info);
    }
    return overlays
        .filter(el => !el.hidden)
        .map(el => {
            const b = el.getBoundingClientRect();
            return [
                b.left - box.left - 4,
                b.top - box.top - 4,
                b.right - box.left + 4,
                b.bottom - box.top + 4,
            ];
        });
}

function link(name, url) {
    const a = helper('a', name);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
}

// Report panel and town selection

let previousView = null;

function dismiss(restore = true) {
    if (restore && previousView) {
        camera = previousView;
    }
    if (camera?.planned) {
        delete camera.planned;
    }
    previousView = null;
    current = focusPlace = null;
    info.hidden = true;
    key.hidden = false;
    results.hidden = true;
    search.value = '';
    if (restore) {
        draw();
    }
}

// A town mention has no street coordinates. Use its existing label and
// search result, and keep it out of all location counts and clusters.
function townLabel(id, x, y, font) {
    const el = helper('button', townName(id), 'town-label');
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.font = font;
    el.setAttribute('aria-label', townName(id) + ' community update');
    el.onclick = e => {
        if (e.detail === 0) {
            chooseTown(id);
        }
    };
    return el;
}
// Town notices, earlier counts and planned work

const planBox = $('#plan');
function addPlanLine(name, text) {
    const item = helper('div', '');
    item.append(helper('strong', name + ' '), text);
    planBox.append(item);
}

function appendTownUpdate(town) {
    const areas = restoration.areas.filter(a => a.town === +town);
    if (areas.length) {
        planBox.append(helper('p', areas.map(a => a.text).join(' ')));
        planBox.append(helper('small', restoration.notice));
    } else {
        planBox.append(helper('p', 'RMLD did not list this town among its focus areas.'));
    }
    const afternoon = B.afternoonOutage;
    if (afternoon?.town === +town) {
        const streets = shown.filter(afternoonAt).map(row => row.label.split(' · ')[0]);
        addPlanLine('2 PM shutoff · Restored', streets.join(', '));
        planBox.append(helper('small', afternoon.signals));
    }

    const community = B.townNotes[town]?.community;
    if (community) {
        addPlanLine('Community reports · Unverified', community);
    }
    planBox.append(helper('small', restoration.service));
}

function appendEarlierMap(town, row, nearby) {
    let heading;
    let detail;
    if (nearby) {
        const prefix = nearby.key === row.key ? '' : 'Nearby · ';
        heading = prefix + nearby.count + ' customers out · ' + nearby.area;
        detail = 'Case #' + nearby.id + ' began ' + nearby.since + '.';
    } else {
        const local = cases.filter(c => c.town === +town);
        heading = local.length
            ? total(local) + ' customers out across ' + local.length + ' mapped areas'
            : 'No customers listed without power';
        const describe = c =>
            c.area + ' (' + c.count + (c.superseded ? ', later updated' : '') + ')';
        detail = local.map(describe).join(' · ');
    }

    if (restoration) {
        planBox.append(helper('strong', 'Earlier map · ' + asOf));
    }
    addPlanLine(heading, detail);
    const attribution = helper('small', '');
    if (nearby && !restoration) {
        attribution.append(link('RMLD · ' + asOf, utility.url), ' · ');
    }
    attribution.append(
        link('Reading Recap', utility.recap),
        ' estimates street locations from ',
        nearby && !restoration ? 'this map' : link('RMLD’s map', utility.url),
        '. Individual service may vary.'
    );
    planBox.append(attribution);
}

function recapLink() {
    return link('Reading Recap’s map', outage.recap.url);
}

function appendPlannedOverview(focusOutage) {
    if (focusOutage) {
        const guide = helper('div', '', 'route-key');
        guide.append(helper('span', 'RMLD route'), helper('span', 'Possible side streets'));
        planBox.append(guide);
    } else {
        planBox.append(helper('strong', 'Planned outage · ' + outage.window));
    }

    addPlanLine(
        'Affected area',
        scheduled.map(r => r.label.replace(' · ', ', ')).join(' · ')
    );
    planBox.append(helper('p', outage.reason), helper('small', outage.sideStreets));
}

/** Return true when the planned outage is the only relevant notice. */
function appendPlannedWork(town, row, focusOutage) {
    if (+town !== outage?.town) {
        return false;
    }
    if (!row) {
        appendPlannedOverview(focusOutage);
        return focusOutage;
    }

    if (row.kind === 'scheduled') {
        planBox.append(helper('p', outage.reason), helper('small', outage.sideStreets));
        return true;
    }

    const earlier = B.earlierPlannedOutage;
    if (earlier && row.key === 'SUMMER AVENUE|WALNUT STREET') {
        const history = helper('small', 'Earlier outage · ' + earlier.window + ' · ');
        history.append(
            link('Reading Recap’s map', earlier.recap.url),
            ' · ',
            link('Town update', earlier.townRecovery.url)
        );
        planBox.append(history);
        return true;
    }

    const match = recapMatch(row);
    if (match) {
        const woods = match === 'woods';
        const route = outage.connections[row.key];
        const explanation = helper('div', '');
        explanation.append(
            helper('strong', 'Planned outage · ' + outage.window),
            recapLink(),
            woods
                ? ' shows the Reading Woods loops. RMLD named the neighborhood without ' +
                      'specifying individual buildings.'
                : ' marks ' +
                      row.label +
                      ' as a possible side street. ' +
                      (route ? 'It connects to ' + pretty(route) + '. ' : '') +
                      'RMLD included side streets without naming this one.'
        );
        if (row.key === 'SUMMIT DRIVE') {
            explanation.append(
                ' The original notice says “Summer Drive.” That name remains unresolved.'
            );
        }
        planBox.append(explanation);
        return true;
    }

    // A report at a different intersection on a long side street can be far
    // outside the planned work. Only flag that junction if it is on the route.
    const street = row.key.split('|').find(name => {
        const route = outage.connections[name];
        return route && (row.key === name || row.key.split('|').includes(route));
    });
    if (street) {
        addPlanLine(
            'Possible side street · ' + outage.window,
            pretty(street) +
                ' connects to ' +
                pretty(outage.connections[street]) +
                '. ' +
                outage.sideStreets
        );
        return true;
    }
    return false;
}

function crewAreaLabel(area) {
    if (!area.mapTown) {
        return area.label;
    }
    const listed = townName(area.town);
    const mapped = townName(area.mapTown);
    return area.label + ' (listed under ' + listed + ', mapped in ' + mapped + ')';
}

function appendCrewHistory(town, row, nearby) {
    if (row) {
        const area = crewAt(row);
        if (area) {
            addPlanLine(
                bulletin,
                tags[area.status][1].split(' · ')[0] + ' — ' + area.label + '.'
            );
        } else if (row.kind === 'reconnect') {
            addPlanLine(
                bulletin,
                'Individual service repairs follow area restoration. RMLD expected ' +
                    'them toward the end of the 72-hour window.'
            );
        } else if (
            !nearby &&
            [
                'reported',
                'report',
                'out',
                'wire',
                'work',
                'damage',
                'ask',
                'mixed',
                'cleared',
                'tree',
            ].includes(row.kind)
        ) {
            addPlanLine(bulletin, crewPlan.unlisted);
        }
    } else {
        const history = helper('strong', bulletin);
        if (crewPlan.url) {
            history.replaceChildren(link(bulletin, crewPlan.url));
        }
        planBox.append(history);
        const areas = crewPlan.areas.filter(a => a.town === +town || a.mapTown === +town);
        for (const status of ['restored', 'complete', 'progress', 'enroute', 'evening']) {
            const list = areas.filter(area => area.status === status).map(crewAreaLabel);
            if (list.length) {
                addPlanLine(tags[status][1].split(' · ')[0], list.join(' · '));
            }
        }
        planBox.append(helper('small', crewPlan.notice));
    }
}

function showPlan(town, row, focusOutage = false) {
    planBox.replaceChildren();
    const service = $('#service');
    service.open = row?.kind === 'reconnect';
    service.hidden =
        focusOutage ||
        !crewPlan ||
        (!!row &&
            !['restored', 'back', 'partial', 'remaining', 'reconnect'].includes(row.kind));

    const plannedOnly = appendPlannedWork(town, row, focusOutage);
    if (afternoonAt(row)) {
        planBox.append(helper('p', B.afternoonOutage.reason));
    }
    if (restoration && !row && !focusOutage) {
        appendTownUpdate(town);
    }
    const nearby = row && caseAt(row);
    if (utility && !focusOutage && (!row || nearby)) {
        appendEarlierMap(town, row, nearby);
    }

    // A newer street update supersedes the old plan and its generic time estimate.
    if (crewPlan && !plannedOnly && !(row && focusAt(row))) {
        appendCrewHistory(town, row, nearby);
    }
    planBox.hidden = !planBox.childElementCount;
}

function townStatus(focusOutage) {
    if (focusOutage) {
        return 'Planned outage · ' + outage.window;
    }
    if (restoration) {
        return 'RMLD · ' + restoration.time;
    }
    if (utility) {
        return 'RMLD · ' + asOf;
    }
    return bulletin || 'Town update · Unverified';
}

function chooseTown(id, focusOutage = false) {
    dismiss(false);
    const update = B.townNotes?.[id];
    if (update) {
        key.hidden = true;
        info.hidden = false;

        $('#place').textContent = townName(id);
        $('#status').textContent = townStatus(focusOutage);
        showPlan(id, null, focusOutage);
        $('#plan').after($('#note'));
        $('#status').style.setProperty(
            '--tone',
            focusOutage ? categories.scheduled[1] : '#416074'
        );
        $('#note').textContent = focusOutage ? '' : update.note;
        $('.safety').hidden = true;
        $('#source').replaceChildren();
        if (!focusOutage) {
            $('#source').append(
                update.url ? link(update.source, update.url) : helper('span', update.source)
            );
        }
        info.scrollTop = 0;
    }

    camera = fitCamera(id);
    if (focusOutage) {
        const [w, h] = size();
        const side = innerHeight <= 520 && innerWidth > innerHeight;
        const { l, r, t, b } = bounds([...plannedRoutes, ...sideRoutes]);
        const availableW = w - (side ? info.offsetWidth + 24 : 0);
        const top = side ? 20 : 70;
        const availableH = h - top - (side ? 24 : info.offsetHeight + 28);
        const z = Math.max(
            0.065,
            Math.min((availableW - 32) / (r - l), (availableH - 24) / (b - t), 0.54)
        );
        camera = {
            x: (l + r) / 2 - (w - availableW) / (2 * z),
            y: (b + t) / 2 + (h - availableH - 2 * top) / (2 * z),
            z,
            planned: true,
        };
    }
    draw();
    (update ? $('#close') : canvas).focus({ preventScroll: true });
}

function centerSelection() {
    const [w, h] = size();
    const panel = info.getBoundingClientRect();
    const box = geo.getBoundingClientRect();
    const side = panel.left - box.left < 10 && panel.width < w * 0.5;
    const x = side ? (w + panel.right - box.left - 46) / 2 : w / 2;
    const y = side ? h / 2 : (panel.top - box.top + 58) / 2;
    const z = Math.max(camera.z, clip(w / 1550, 0.38, 0.78));
    camera = {
        x: focusPlace.xy[0] + (w / 2 - x) / z,
        y: focusPlace.xy[1] + (h / 2 - y) / z,
        z,
    };
}

function reportStatus(row) {
    if (row.kind) {
        return tag(row);
    }
    if (caseAt(row)) {
        return 'Nearby outage · Power unknown';
    }
    if (+row.town === outage?.town && (outage.connections[row.key] || recapMatch(row))) {
        return 'Near planned work · Power unknown';
    }
    return 'No report for this street';
}

function choose(row) {
    if (!previousView) {
        previousView = { ...camera };
    }
    focusPlace = row;
    current = row.kind ? row : null;
    results.hidden = true;
    search.value = '';
    key.hidden = true;
    info.hidden = false;
    $('#place').textContent = row.label + ' · ' + townName(row.town);
    $('#status').textContent = reportStatus(row);

    if (row.kind === 'back') {
        $('#status').prepend(symbol(helper('span', '', 'symbol'), 'local'));
    }
    $('#status').style.setProperty(
        '--tone',
        current ? tone(row) : recapMatch(row) ? '#923366' : '#416074'
    );
    showPlan(row.town, row);
    $('#note').textContent = row.note || 'Power status is unknown.';
    // Show a newer restoration before the historical crew plan it supersedes.
    if (
        focusAt(row) ||
        afternoonAt(row) ||
        row.kind === 'wire' ||
        (['back', 'restored'].includes(row.kind) && crewAt(row)?.status === 'progress')
    ) {
        $('#plan').before($('#note'));
    } else {
        $('#plan').after($('#note'));
    }
    $('.safety').hidden = row.kind !== 'wire' && !wireHistory(row);
    const area = roadLimit(row);
    const location =
        area?.segment || area?.lines || area?.pointOnly
            ? 42.616 - row.xy[1] / 100000 + ',' + (row.xy[0] / 73700 - 71.22)
            : row.key.split('|').map(pretty).join(' & ') +
              ', ' +
              townName(row.town) +
              ', MA';
    const source = $('#source');
    source.replaceChildren();
    if (row.source && !(caseAt(row) && row.url === utility?.url)) {
        source.append(row.url ? link(row.source, row.url) : helper('span', row.source));
    }
    if (utility && row.kind === 'restored' && row.url === utility.url) {
        source.append(link('Reading Recap · Approximate area', utility.recap));
    }
    source.append(
        link(
            'Google Maps ↗',
            'https://www.google.com/maps/search/?api=1&query=' +
                encodeURIComponent(location)
        )
    );
    info.scrollTop = 0;
    centerSelection();
    draw();
    $('#close').focus({ preventScroll: true });
}

$('#close').onclick = () => {
    dismiss();
    canvas.focus({ preventScroll: true });
};

// Street and town search

const normalize = s =>
    s
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/\bolde\b/g, 'old')
        .replace(/\bapplegate\b/g, 'apple gate')
        .replace(/\beast way\b/g, 'eastway')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
const towns = groupIDs.map(town => ({ town, label: townName(town), isTown: true }));
if (outage?.unmapped) {
    towns.push({
        town: outage.town,
        label: outage.unmapped + ' · ' + townName(outage.town) + ' (unmapped)',
        isTown: true,
        notice: true,
    });
}

const reported = new Set(shown.map(r => r.town + '|' + r.key));
const unreported = catalog.filter(row => !reported.has(row.town + '|' + row.key));

function searchWords(row) {
    const names = [row.label, row.key, townName(row.town)];
    const limit = afternoonAt(row);
    if (limit?.from) {
        names.push(limit.from, limit.to);
    }
    const area = row.kind && crewAt(row);
    if (area?.mapTown) {
        names.push(townName(area.town));
    }
    if (row.key === 'OLD TOWNE ROAD') {
        names.push('Old Tower Road');
    }
    if (row.kind === 'scheduled' && row.key === 'SUMMER AVENUE') {
        names.push('Summer Street');
    }
    return normalize(names.join(' ')).split(' ');
}

const places = [...towns, ...shown, ...unreported].map(row => ({
    row,
    words: searchWords(row),
}));

function searchRank(row) {
    if (row.notice) {
        return 1;
    }
    if (row.isTown) {
        return 6;
    }
    if (row.kind === 'scheduled') {
        return 4;
    }
    if (row.kind) {
        return 2;
    }
    return recapMatch(row) ? 1 : 0;
}

function find() {
    const q = normalize(search.value);
    results.replaceChildren();
    results.hidden = !q;
    if (!q) {
        return;
    }

    const suffixes = {
        rd: 'road',
        dr: 'drive',
        ln: 'lane',
        ct: 'court',
        blvd: 'boulevard',
    };
    const terms = q
        .replace(/\b(?:at|and)\b/g, ' ')
        .trim()
        .split(/ +/)
        .map(term => suffixes[term] || term);
    const matches = places.filter(p =>
        terms.every(t => p.words.some(word => word.startsWith(t)))
    );

    // Prefer Forest Street itself over a different street ending at Forest.
    // If two reports name Main Street, keep the evening shutoff first.
    function rank({ row }) {
        const street = normalize(row.key?.split('|')[0] || '').split(' ');
        const direct =
            row.kind && street.every((word, i) => terms[i] && word.startsWith(terms[i]));
        return searchRank(row) + Number(normalize(row.label) === q) + (direct ? 3 : 0);
    }
    matches.sort((a, b) => rank(b) - rank(a));
    if (!matches.length) {
        results.append(helper('small', 'No matching street or town.'));
    }

    for (const { row } of matches.slice(0, 14)) {
        const btn = helper(
            'button',
            row.isTown ? row.label : row.label + ' · ' + townName(row.town)
        );
        if (row.kind) {
            const status = helper('small', tag(row));
            status.style.color = tone(row);
            btn.append(status);
        } else if (!row.isTown && caseAt(row)) {
            btn.append(helper('small', 'Nearby outage · Power unknown'));
        } else if (recapMatch(row)) {
            btn.append(helper('small', 'Reading Recap · Approximate area'));
        }
        btn.onclick = () => {
            search.blur();
            if (row.isTown) {
                chooseTown(row.town, row.notice);
            } else {
                choose(row);
            }
        };
        results.append(btn);
    }
    results.scrollTop = 0;
}

// Search navigation and keyboard shortcuts

search.oninput = search.onfocus = find;
search.onkeydown = e => {
    if (!['Enter', 'ArrowDown'].includes(e.key) || results.hidden) {
        return;
    }
    const first = results.querySelector('button');
    if (first) {
        e.preventDefault();
        e.key === 'Enter' ? first.click() : first.focus();
    }
};

results.onkeydown = e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) {
        return;
    }
    e.preventDefault();
    if (e.key === 'ArrowDown') {
        e.target.nextElementSibling?.focus();
    } else {
        (e.target.previousElementSibling || search).focus();
    }
};

document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.locate')) {
        results.hidden = true;
    }
});
document.addEventListener('focusin', e => {
    if (!e.target.closest('.locate')) {
        results.hidden = true;
    }
});
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') {
        return;
    }
    if (!results.hidden) {
        search.focus();
        results.hidden = true;
        search.value = '';
    } else if (!info.hidden) {
        $('#close').click();
    } else {
        home();
        draw();
    }
});

// Viewport changes and the planned outage link

let lastFit = null;
new ResizeObserver(() => {
    const fit = fitCamera('all');
    if (!camera || camera.z === lastFit?.z) {
        camera = fit;
    }
    if (previousView && previousView.z === lastFit?.z) {
        previousView = fit;
    }
    if (focusPlace) {
        centerSelection();
    }
    lastFit = fit;
    draw();
}).observe(geo);

function openPlannedLink() {
    if (outage && location.hash === '#planned') {
        chooseTown(outage.town, true);
    } else {
        draw();
    }
}

window.addEventListener('hashchange', openPlannedLink);
openPlannedLink();
