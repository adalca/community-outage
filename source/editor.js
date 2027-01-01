// Search and select a place

// Search across the town boundaries, even if the list currently has a filter.
const finder = $('#search');
const resultsBox = $('#results');
const normal = s =>
    s
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/\bolde\b/g, 'old')
        .replace(/\bapplegate\b/g, 'apple gate')
        .replace(/[^a-z0-9 ]+/g, ' ')
        .trim();

function findStreet() {
    resultsBox.replaceChildren();
    const q = normal(finder.value);
    resultsBox.hidden = !q;
    if (!q) {
        return;
    }
    const terms = q
        .split(/\s+/)
        .map(
            t =>
                ({ rd: 'road', dr: 'drive', ln: 'lane', ct: 'court', blvd: 'boulevard' })[
                    t
                ] || t
        );
    const matchesTerms = p => {
        const name = normal(p.label + ' ' + p.key + ' ' + townName(p.town));
        return terms.every(t => name.split(' ').some(word => word.startsWith(t)));
    };
    const results = catalog.filter(matchesTerms);
    results.sort(
        (a, b) =>
            Number(normal(b.label).startsWith(q)) - Number(normal(a.label).startsWith(q)) ||
            a.label.localeCompare(b.label)
    );
    if (!edit) {
        results.unshift(
            ...reports
                .filter(
                    r => (r.key.includes('|') || r.kind === 'scheduled') && matchesTerms(r)
                )
                .sort(
                    (a, b) =>
                        Number(b.kind === 'scheduled') - Number(a.kind === 'scheduled')
                )
        );
    }
    if (!results.length) {
        resultsBox.append(
            helper('small', 'No matching street or area. Try just the street name.')
        );
    }
    for (const place of results.slice(0, 12)) {
        const match = place.id
            ? place
            : reports.find(r => r.town === place.town && r.key === place.key);
        const btn = helper(
            'button',
            place.label + ' · ' + townName(place.town) + (match ? '  #' + match.id : '')
        );
        btn.onclick = () => {
            resultsBox.hidden = true;
            finder.value = place.label + ', ' + townName(place.town);
            if (
                edit?.original &&
                (place.town !== edit.original.town ||
                    !edit.original.key.split('|').includes(place.key))
            ) {
                $('#hint').textContent =
                    'Move this report along its named street. Cancel to search for another ' +
                    'place.';
                return;
            }
            if ($('#town').value !== 'all' && $('#town').value != place.town) {
                $('#town').value = 'all';
            }
            filter = 'All places';
            render(match);
            if (edit) {
                edit.at = null;
                focusOn(place);
                placeAt(place.xy);
            } else if (match) {
                choose(match, true);
            } else {
                choose(null, false, false);
                $('#info').textContent =
                    place.label +
                    ' · ' +
                    townName(place.town) +
                    ' — No exact street match in these reports. Power status unknown.';
                focusOn(place);
            }
        };
        resultsBox.append(btn);
    }
}

finder.oninput = findStreet;
finder.onfocus = findStreet;
finder.onkeydown = e => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        const first = resultsBox.querySelector('button');
        if (first && !resultsBox.hidden) {
            e.key === 'Enter' ? first.click() : first.focus();
        }
    }
};
document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.locate')) {
        resultsBox.hidden = true;
    }
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        resultsBox.hidden = true;
        if (edit) {
            endEdit();
        } else {
            focusPlace = null;
            refresh();
        }
    }
});

// Edit a report

const notes = {
    report: 'A community report suggests power was out near this point. The extent is unknown.',
    ask: 'A commenter requested an update here. Power status is unknown.',
    back: 'Someone reported power back nearby. This may only apply to part of the area.',
    mixed: 'A possible restoration was mentioned without clear confirmation.',
    partial: 'Most customers were reportedly restored. Some may still have been out.',
    work: 'A repair was reported near this location. Power status is unknown.',
};

for (const k of Object.keys(notes)) {
    $('#kind').add(new Option(statusKey[k][1], k));
}

function endEdit() {
    edit = null;
    $('#edit').hidden = true;
    $('#options').hidden = true;
    geo.classList.remove('placing');
    $('#add').hidden = false;
    $('#public').value = '';
    $('#kind').value = '';
    refresh();
}

function startEdit(original) {
    const previous = focusPlace;
    endEdit();
    edit = { original, at: null, candidates: [] };
    $('#add').hidden = true;
    $('#edit').hidden = false;
    $('#editTitle').textContent = original
        ? 'Move #' + original.id + ' · ' + original.label
        : 'Place a community report';
    $('#hint').textContent = original
        ? 'Tap a point along this street or area. This keeps the report and its ' +
          'source.'
        : 'Zoom in, then tap a road or search above. Choose a nearby street, ' +
          'never a house number.';
    $('#kind').hidden = $('#public').hidden = !!original;
    $('#accept').textContent = original ? 'Confirm move' : 'Add to map';
    geo.classList.add('placing');
    if (original) {
        focusOn(original);
    } else if (previous && !previous.id && inFrame(previous.xy)) {
        placeAt(previous.xy);
    } else {
        focusPlace = null;
        draw();
    }
    if (
        geo.getBoundingClientRect().top < 0 ||
        geo.getBoundingClientRect().bottom > innerHeight
    ) {
        $('.atlas').scrollIntoView({ block: 'start' });
    }
}

$('#cancel').onclick = endEdit;
$('#add').onclick = () => startEdit(null);

// Snap a pin to a street or an intersection

function nearest(point, original) {
    const choices = new Map();
    const tolerance = Math.max(45, Math.min(250, 46 / camera.z));
    function consider(town, key, x, y) {
        const dist = Math.hypot(point[0] - x, point[1] - y);
        const id = town + '-' + key;
        if (dist > tolerance || dist >= (choices.get(id)?.dist ?? Infinity)) {
            return;
        }
        choices.set(id, {
            town,
            key,
            label: pretty(key),
            xy: [Math.round(x), Math.round(y)],
            dist,
        });
    }
    for (const s of streets) {
        if (!s.key || ($('#town').value !== 'all' && s.town != $('#town').value)) {
            continue;
        }
        if (
            original &&
            (s.town !== original.town || !original.key.split('|').includes(s.key))
        ) {
            continue;
        }
        if (
            point[0] < s.l - tolerance ||
            point[0] > s.r + tolerance ||
            point[1] < s.t - tolerance ||
            point[1] > s.b + tolerance
        ) {
            continue;
        }
        for (let i = 2; i < s.line.length; i += 2) {
            const ax = s.line[i - 2];
            const ay = s.line[i - 1];
            const dx = s.line[i] - ax;
            const dy = s.line[i + 1] - ay;
            const k = clip(
                ((point[0] - ax) * dx + (point[1] - ay) * dy) / (dx * dx + dy * dy || 1),
                0,
                1
            );
            consider(s.town, s.key, ax + k * dx, ay + k * dy);
        }
    }
    for (const [id, key] of [
        [213, 'MARTINS POND'],
        [164, 'PILLINGS POND'],
        [164, 'THE GRANT'],
    ]) {
        if (
            ($('#town').value !== 'all' && $('#town').value != id) ||
            (original && original.key !== key)
        ) {
            continue;
        }
        const xy = G.places[id][key];
        if (!xy) {
            continue;
        }
        if (original && Math.hypot(point[0] - xy[0], point[1] - xy[1]) < 550) {
            consider(id, key, ...point);
        } else {
            consider(id, key, ...xy);
        }
    }
    return [...choices.values()].sort((a, b) => a.dist - b.dist).slice(0, 6);
}

function placeAt(point) {
    edit.candidates = nearest(point, edit.original);
    const input = $('#street');
    input.replaceChildren();
    edit.at = null;
    for (const [i, p] of edit.candidates.entries()) {
        input.add(new Option(p.label + ' · ' + townName(p.town), String(i)));
    }
    $('#options').hidden = !input.options.length;
    if (input.options.length) {
        edit.at = edit.candidates[0];
        focusPlace = null;
        $('#hint').textContent =
            'Check the street and town. Tap another point to adjust before saving.';
        if (camera.z < 0.32) {
            focusOn(edit.at);
        }
    } else {
        $('#hint').textContent = edit.original
            ? 'Choose a point on the highlighted street or near this landmark.'
            : 'No nearby named road. Zoom in or search for the street above.';
    }
    draw();
}

$('#street').onchange = () => {
    edit.at = edit.candidates[$('#street').selectedIndex];
    draw();
};

function changed(row) {
    $('#undo').hidden = !historyStack.length;
    $('#changes').hidden = false;
    $('#changes').textContent = historyStack.length
        ? 'Local edits only. Use Save map to keep a copy before closing.'
        : 'Changes undone.';
    endEdit();
    filter = 'All places';
    render(row);
    if (row) {
        choose(row, true);
    }
}

// Apply or undo a change

$('#accept').onclick = () => {
    if (!edit?.at) {
        return;
    }
    const { at, original } = edit;
    const edited = new Date().toISOString();
    if (original) {
        historyStack.push({ row: original, before: { ...original } });
        original.xy = at.xy;
        original.edited = edited;
        changed(original);
    } else {
        const kind = $('#kind').value;
        if (!kind) {
            $('#hint').textContent = 'Choose a status for this report.';
            $('#kind').focus();
            return;
        }
        let url = '';
        if ($('#public').value.trim()) {
            try {
                const link = new URL($('#public').value);
                if (link.protocol !== 'https:' || link.username || link.password) {
                    throw Error();
                }
                for (const key of [...link.searchParams.keys()]) {
                    if (/^utm_|^fbclid$|^mibextid$|^ref$/i.test(key)) {
                        link.searchParams.delete(key);
                    }
                }
                url = link.href;
            } catch {
                $('#hint').textContent = 'Use a public HTTPS link or leave it blank.';
                return;
            }
        }
        const row = {
            ...at,
            kind,
            source: url ? 'Public discussion ↗' : 'Community report',
            note: notes[kind],
            url,
            edited,
            id: reports.length + 1,
        };
        reports.push(row);
        historyStack.push({ row });
        changed(row);
    }
};

$('#undo').onclick = () => {
    const last = historyStack.pop();
    if (!last) {
        return;
    }
    if (last.before) {
        Object.assign(last.row, last.before);
    } else {
        reports.pop();
    }
    if (last.before && $('#town').value != last.row.town) {
        $('#town').value = 'all';
    }
    focusPlace = null;
    changed(last.before ? last.row : null);
};

// Save a self-contained copy of the edited map

$('#saveMap').onclick = () => {
    const batch = {
        ...B,
        reports: reports.map(r => [
            r.town,
            r.key,
            r.label,
            r.kind,
            r.note,
            r.source,
            r.url || '',
            r.xy,
            r.edited || null,
        ]),
    };
    const json = JSON.stringify(batch, null, 2).replaceAll('<', '\\u003c');
    const output = cleanDocument.replace(
        /(<script type="application\/json" id="batch">)[\s\S]*?(<\/script>)/,
        (_, open, close) => open + '\n' + json + '\n' + close
    );
    download(
        new Blob([output], { type: 'text/html;charset=utf-8' }),
        'four-towns-map.html'
    );
    $('#changes').hidden = false;
    $('#changes').textContent =
        'Your downloaded map includes all ' +
        reports.length +
        ' reports, even those outside this view.';
};
