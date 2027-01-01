const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

process.chdir(path.dirname(__dirname));
const app = pathToFileURL(path.resolve('publish/index.html')).href;

// Source dates, case counts and the crew plan

const {
    reports,
    townNotes,
    crewPlan,
    plannedOutage,
    afternoonOutage,
    earlierPlannedOutage,
    utility,
    restoration,
    snapshot,
} = require('./reports.json');
assert.ok(new Date(utility.at) < new Date(snapshot));

assert.equal(restoration.areas.flatMap(a => a.keys).length, 21);
for (const a of restoration.areas) {
    for (const key of a.keys) {
        const matches = reports.filter(r => r[0] === a.town && r[1] === key);
        assert.equal(matches.length, 1, key);
        assert.ok(matches[0][5].includes(restoration.time), key);
    }
}

const totals = { 164: 137, 213: 176, 246: 84, 342: 0 };
assert.equal(utility.cases.length, 18);
assert.equal(new Set(utility.cases.map(c => c.id)).size, 18);
for (const [town, n] of Object.entries(totals)) {
    assert.equal(
        utility.cases.filter(c => c.town === +town).reduce((sum, c) => sum + c.count, 0),
        n
    );
}

for (const c of utility.cases) {
    assert.ok(c.count > 0);
    const kinds = c.superseded
        ? ['restored', 'progress', 'queued', 'unknown']
        : ['active', 'wire'];
    assert.equal(
        reports.filter(r => r[0] === c.town && r[1] === c.key && kinds.includes(r[3]))
            .length,
        1
    );
}

// The two Jan 1 shutoffs overlap on Main Street but have distinct limits.
assert.equal(afternoonOutage.start, '2027-01-01T14:00:00-05:00');
assert.equal(afternoonOutage.restored, '2027-01-01T14:37:00-05:00');
assert.equal(Object.keys(afternoonOutage.limits).length, 13);
for (const key of Object.keys(afternoonOutage.limits)) {
    const restored = reports.filter(
        r => r[0] === afternoonOutage.town && r[1] === key && r[3] === 'restored'
    );
    assert.equal(restored.length, 1, key);
    assert.ok(restored[0][5].includes(afternoonOutage.time), key);
}

assert.equal(reports.filter(r => r[3] === 'scheduled').length, 1);
assert.equal(plannedOutage.start, '2027-01-01T18:00:00-05:00');
assert.equal(plannedOutage.end, '2027-01-01T20:30:00-05:00');
assert.equal(earlierPlannedOutage.reports.length, 8);
assert.equal(crewPlan.time, '4 PM EST');
assert.equal(crewPlan.areas.length, 16);
for (const [status, count] of Object.entries({
    restored: 9,
    progress: 4,
    complete: 1,
    enroute: 1,
    evening: 1,
})) {
    assert.equal(crewPlan.areas.filter(a => a.status === status).length, count, status);
}
assert.deepEqual(fs.readFileSync('index.html'), fs.readFileSync('publish/index.html'));

(async () => {
    const b = await chromium.launch({ channel: 'chrome', headless: true });
    const errors = [];
    try {
        for (const [width, height] of [
            [1350, 870],
            [390, 844],
            [320, 568],
            [844, 390],
        ]) {
            const touch = width < 500;
            const p = await b.newPage({
                viewport: { width, height },
                hasTouch: touch,
                isMobile: touch,
                offline: true,
            });
            p.setDefaultTimeout(15000);
            p.on('pageerror', e => errors.push(e.message));
            p.on('request', req => {
                if (req.url().startsWith('http')) {
                    errors.push(req.url());
                }
            });

            await p.goto(app);
            await p.waitForFunction(() => window.document.querySelectorAll('.pin').length);
            assert.match(
                await p.locator('#date').innerText(),
                /Reading · Main St planned outage · approx. 6–8:30 PM EST/
            );
            assert.match(
                await p.locator('header p').innerText(),
                /unverified community reports/
            );
            assert.match(await p.locator('header p').innerText(), /Jan 1, 5 PM EST/);
            assert.match(await p.locator('header p').innerText(), /through 5:08 PM EST/);
            assert.doesNotMatch(
                await p.locator('header p').innerText(),
                /397 customers out/
            );

            const local = reports.filter(r => r[3] === 'back');
            assert.equal(await p.locator('.pin.reported-back svg').count(), local.length);
            assert.equal(await p.locator('#key .reported-back svg').count(), 1);
            assert.ok(
                await p.evaluate(() => {
                    const cluster = makePin({
                        group: 'local',
                        members: shown.filter(r => r.kind === 'back'),
                    });
                    return (
                        cluster.classList.contains('reported-back') &&
                        cluster.querySelector('svg') &&
                        cluster.textContent ===
                            String(shown.filter(r => r.kind === 'back').length)
                    );
                })
            );

            await p.screenshot({ path: 'source/simple-' + width + '.png' });
            assert.equal(
                await p.locator('#info:visible,aside,.filters,#add,#save').count(),
                0
            );
            assert.equal(
                await p.locator('button:visible:not(.pin):not(.town-label)').count(),
                2
            );

            // Open each pin, including pins inside clusters, and verify its details.

            const coverage = await p.evaluate(() => {
                const problems = [];
                if (
                    document.body.scrollWidth > innerWidth ||
                    document.documentElement.scrollHeight > innerHeight
                ) {
                    problems.push('overflow');
                }
                const hit = el => {
                    if (!el) {
                        return false;
                    }
                    const box = el.getBoundingClientRect();
                    return (
                        document
                            .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
                            ?.closest('button') === el
                    );
                };
                for (const row of shown) {
                    const clustered = [...document.querySelectorAll('.cluster')].find(el =>
                        el.dataset.members.split(',').includes(String(row.id))
                    );
                    if (clustered) {
                        if (!hit(clustered)) {
                            problems.push('Cluster covered ' + row.id);
                        }
                        clustered.click();
                    }
                    const pin = document.querySelector('.pin[data-id="' + row.id + '"]');
                    if (!hit(pin)) {
                        problems.push('Missing or covered ' + row.id);
                    }
                    if (pin) {
                        if (
                            pin.classList.contains('reported-back') !==
                            (row.kind === 'back')
                        ) {
                            problems.push('Wrong community checkmark ' + row.id);
                        }
                        pin.click();
                        if (!!$('#status .reported-back') !== (row.kind === 'back')) {
                            problems.push('Wrong detail checkmark ' + row.id);
                        }
                        if (
                            $('#note').textContent !== row.note ||
                            info.hidden ||
                            !hit($('.pin[aria-pressed=true]'))
                        ) {
                            problems.push('Wrong selection ' + row.id);
                        }
                        const plan = !focusAt(row) && crewAt(row);
                        if (
                            focusAt(row) &&
                            $('#plan').textContent.includes('Earlier RMLD update')
                        ) {
                            problems.push('Superseded crew plan ' + row.id);
                        }
                        if (
                            plan &&
                            (!$('#plan').textContent.includes(plan.label) ||
                                !$('#plan').textContent.includes(
                                    tags[plan.status][1].split(' · ')[0]
                                ) ||
                                (row.kind !== plan.status &&
                                    !(
                                        ['back', 'restored'].includes(row.kind) &&
                                        plan.status === 'progress'
                                    ) &&
                                    !(
                                        row.kind === 'active' &&
                                        ['evening', 'enroute'].includes(plan.status)
                                    )))
                        ) {
                            problems.push('Wrong crew plan ' + row.id);
                        }
                        if (row.kind === 'active' || (row.kind === 'wire' && caseAt(row))) {
                            const c = caseAt(row);
                            if (
                                !c ||
                                !$('#plan').textContent.includes('Case #' + c.id) ||
                                !$('#plan').textContent.includes(
                                    c.count + ' customers out'
                                ) ||
                                !$('#plan a[href="' + utility.recap + '"]')
                            ) {
                                problems.push('Missing outage data ' + row.id);
                            }
                        }
                        if (
                            row.kind === 'wire' &&
                            ($('.safety').hidden || category(row) !== 'wires')
                        ) {
                            problems.push('Missing wire warning ' + row.id);
                        }
                        if (
                            wireHistory(row) &&
                            ($('.safety').hidden || !pin.classList.contains('wire-history'))
                        ) {
                            problems.push('Missing earlier wire warning ' + row.id);
                        }
                        $('#close').click();
                    }
                    if (clustered) {
                        $('#home').click();
                    }
                }
                return { problems, count: shown.length };
            });
            assert.deepEqual(coverage, { problems: [], count: reports.length });
            console.log(width, 'All ' + coverage.count + ' locations reachable.');

            await p.reload();
            const activate = selector =>
                touch ? p.locator(selector).tap() : p.locator(selector).click();
            await activate('.pin[data-id="1"]');
            assert.equal(await p.locator('#note').innerText(), reports[0][4]);
            await p.screenshot({ path: 'source/detail-' + width + '.png' });
            await activate('#close');
            assert.equal(await p.locator('#home').isVisible(), false);

            // Planned outage coverage and street lookup

            const search = async q => {
                await p.locator('#search').fill(q);
                await p.locator('#search').press('Enter');
            };
            await activate('#date a');
            assert.equal(await p.locator('#place').innerText(), 'Reading');
            const notice = await p.locator('#plan').innerText();
            for (const r of reports.filter(r => r[3] === 'scheduled')) {
                assert.ok(notice.includes(r[2].replace(' · ', ', ')));
            }
            assert.ok(notice.includes(plannedOutage.sideStreets));
            assert.ok(notice.includes(plannedOutage.reason));
            assert.doesNotMatch(notice, /Summer|noon|undefined/);
            assert.match(
                await p.locator('.route-key').innerText(),
                /Possible side streets/
            );
            assert.equal(await p.locator('.pin').count(), 1);
            const connections = await p.evaluate(() => Object.keys(outage.connections));
            assert.equal(connections.length, 9);
            assert.ok(connections.includes('VETERANS WAY'));
            for (const name of ['FRANKLIN STREET', 'FOREST STREET', 'FOREST GLEN ROAD']) {
                assert.ok(!connections.includes(name));
            }

            const covered = await p.locator('.pin').evaluateAll(pins =>
                pins
                    .filter(pin => {
                        const rect = pin.getBoundingClientRect();
                        return (
                            document
                                .elementFromPoint(
                                    rect.x + rect.width / 2,
                                    rect.y + rect.height / 2
                                )
                                ?.closest('button') !== pin
                        );
                    })
                    .map(pin => pin.title)
            );
            assert.deepEqual(covered, []);
            await p.screenshot({ path: 'source/planned-' + width + '.png' });
            await activate('#home');

            await search('Main St Reading');
            assert.equal(
                await p.locator('#place').innerText(),
                'Main St · Franklin St to Forest St · Reading'
            );
            assert.match(await p.locator('#status').innerText(), /approx. 6–8:30 PM/);
            assert.match(await p.locator('#note').innerText(), /2:39 PM.*separate outage/);

            // Trace a continuous north-south section between the two junctions.
            const sections = await p.evaluate(() =>
                roadLimit(current).lines.map(line =>
                    [line[1], line.at(-1)].sort((a, b) => a - b)
                )
            );
            sections.sort((a, b) => a[0] - b[0]);
            assert.equal(sections[0][0], 6183);
            assert.equal(sections.at(-1)[1], 7516);
            for (let i = 1; i < sections.length; i++) {
                assert.equal(sections[i - 1][1], sections[i][0]);
            }
            await activate('#home');

            // Two crossings fall inside polylines. Verify that each highlight
            // ends at the actual cross street, even on the curved Eastway.
            for (const [query, start, end] of [
                ['East Way Reading', [8709, 6393], [8857, 6493]],
                ['Main St Salem Reading', [8683, 9024], [8475, 6183]],
                ['Lowell St Reading', [6915, 8127], [7468, 8426]],
                ['Pearl St Reading', [8837, 7883], [8745, 6186]],
            ]) {
                await search(query);
                assert.match(await p.locator('#status').innerText(), /restored.*2:37 PM/);
                const line = await p.evaluate(() => roadLimit(current).lines[0]);
                assert.deepEqual(line.slice(0, 2), start, query);
                assert.deepEqual(line.slice(-2), end, query);
                if (query.startsWith('Pearl')) {
                    assert.match(
                        await p.locator('#plan').innerText(),
                        /Possible side street/
                    );
                }
                await activate('#home');
            }

            await search('Charles Street Reading');
            assert.ok(await p.evaluate(() => roadLimit(current).pointOnly));
            assert.deepEqual(await p.evaluate(() => current.xy), [9532, 7399]);
            assert.match(await p.locator('#note').innerText(), /endpoint is unclear/);
            await activate('#home');

            await search('Forest St Reading');
            assert.equal(await p.locator('#place').innerText(), 'Forest Street · Reading');
            assert.match(await p.locator('#status').innerText(), /2:37 PM/);
            await activate('#home');

            await search('Nelson Ave Reading');
            assert.match(await p.locator('#plan').innerText(), /Possible side street/);
            assert.match(await p.locator('#status').innerText(), /Power unknown/);
            await activate('#home');

            await search('Summit Drive Reading');
            assert.doesNotMatch(
                await p.locator('#info').innerText(),
                /Planned outage|6–8:30/
            );
            await activate('#home');

            await search('Edgewood');
            assert.equal(await p.locator('#note').innerText(), reports[7][4]);
            await p.keyboard.press('Escape');

            // Town summaries and individual service notices

            for (const [town, id] of [
                ['Reading', 246],
                ['North Reading', 213],
                ['Wilmington', 342],
                ['Lynnfield', 164],
            ]) {
                await search(town);
                assert.equal(await p.locator('#place').innerText(), town);
                assert.equal(await p.locator('#note').innerText(), townNotes[id].note);
                assert.equal(await p.locator('#source').innerText(), townNotes[id].source);
                const plan = await p.locator('#plan').innerText();
                assert.ok(plan.includes(crewPlan.notice));
                assert.ok(plan.includes('Earlier map · Jan 1, 8:34 AM EST'));
                assert.ok(plan.includes(restoration.service));
                if (id === afternoonOutage.town) {
                    assert.ok(plan.includes(afternoonOutage.signals));
                    assert.match(plan, /2:37 PM.*2:39 PM/);
                }
                if (townNotes[id].community) {
                    assert.ok(plan.includes(townNotes[id].community));
                }
                for (const area of restoration.areas.filter(a => a.town === id)) {
                    assert.ok(plan.includes(area.text));
                }
                assert.ok(
                    plan.includes(
                        totals[id]
                            ? totals[id] + ' customers out across '
                            : 'No customers listed without power'
                    )
                );
                for (const area of crewPlan.areas.filter(a => a.town === id)) {
                    assert.ok(plan.includes(area.label));
                }
                assert.ok(await p.locator('#home').isVisible());
                assert.equal(await p.locator('.pin[aria-pressed=true]').count(), 0);
                await activate('#home');

                assert.ok(!(await p.locator('#info').isVisible()));
            }
            await activate('.town-label[aria-label="North Reading community update"]');
            assert.equal(await p.locator('#note').innerText(), townNotes[213].note);
            await p.screenshot({ path: 'source/town-' + width + '.png' });
            await activate('#home');

            for (const [q, expected] of [
                ['Liberty Street', 'Bancroft & Liberty'],
                ['Shawsheen Ave', 'Cushing and Wilton'],
                ['Bates North Reading', 'Bates Avenue'],
                ['Bates Wilmington', 'Bates Avenue'],
                ['North Main Street Lynnfield', 'North Main Street'],
                ['Daventry', 'Daventry Court'],
                ['Comeau Road', 'Comeau Road & Lakeside'],
            ]) {
                await search(q);
                assert.ok((await p.locator('#plan').innerText()).includes(expected), q);
                if (q === 'Shawsheen Ave') {
                    assert.ok(await p.evaluate(() => crewAt(current).segment.length > 4));
                    assert.match(
                        await p.locator('#status').innerText(),
                        /Power unconfirmed/
                    );
                }
                if (q === 'Comeau Road') {
                    assert.ok(await p.locator('.safety').isVisible());
                }
                await activate('#home');
            }
            await search('Russet Lane');
            assert.ok(await p.locator('#service[open]').isVisible());
            assert.equal(
                await p.locator('#service a').first().getAttribute('href'),
                'mailto:rweiden@rmld.com'
            );
            await activate('#home');
            await search('Marla Lane');
            assert.ok(await p.locator('#service').isHidden());
            assert.match(await p.locator('#plan').innerText(), /24–72 hours/);
            await activate('#home');

            // Recent reports and their source labels

            for (const [q, label, status, fragment] of [
                [
                    'Pine Ridge Rd Reading',
                    'Pine Ridge Road · Reading',
                    'Work in progress',
                    '5:08 PM',
                ],
                [
                    'Sullivan Rd',
                    'Sullivan Road · North Reading',
                    'Update requested',
                    '9:10 AM',
                ],
                [
                    'Navillus Rd',
                    'Navillus Road · North Reading',
                    'Restored · RMLD',
                    '5 PM EST',
                ],
                [
                    'Westward Circle',
                    'Westward Circle · North Reading',
                    'Restored · RMLD',
                    '7:59 PM',
                ],
                [
                    'Westchester Drive',
                    'Westchester Drive · North Reading',
                    'Earlier report · Power unknown',
                    '8:32 AM',
                ],
                ['Wilton Drive', 'Wilton Drive · Wilmington', 'Restored · RMLD', '4:44 PM'],
                [
                    'Haverhill St Reading',
                    'Haverhill Street area · Reading',
                    'Restored · RMLD',
                    '6:34 PM',
                ],
                ['Merrow', 'Merrow Road · Lynnfield', 'Restored · RMLD', '4 PM EST'],
                [
                    'Willow St Reading',
                    'Willow Street · Reading',
                    'Work in progress',
                    '4 PM EST',
                ],
                [
                    'Huntingdon and Grey',
                    'Huntingdon Rd & Grey Ln · Lynnfield',
                    'Work in progress',
                    'line crews on scene',
                ],
                [
                    'Caroline Road',
                    'Caroline Road · North Reading',
                    'Road blockage reported',
                    'Town inferred',
                ],
                [
                    'Elm St North Reading',
                    'Upper Elm Street · North Reading',
                    'Work completed · Power unconfirmed',
                    'upper Elm Street repairs complete',
                ],
                [
                    'Richards Road',
                    'Richards Road · Reading',
                    'No outage · RMLD',
                    'Tamarack',
                ],
                [
                    'Timberneck',
                    'Timberneck Drive · Reading',
                    'No outage · RMLD',
                    'Verizon set the pole',
                ],
                ['Tamarack', 'Tamarack Road · Reading', 'No outage · RMLD', 'Richards'],
                [
                    'Forest Glen at Pearl',
                    'Forest Glen Rd & Pearl St · Reading',
                    'Afternoon outage restored · Jan 1, 2:37 PM EST · Earlier wire report',
                    '2:39 PM',
                ],
                [
                    'Summer at Walnut Reading',
                    'Summer Ave & Walnut St · Reading',
                    'Restored · RMLD',
                    'morning tree and repair work',
                ],
                [
                    'Brentwood',
                    'Brentwood Drive · Reading',
                    'Restored · RMLD',
                    'Possible side street',
                ],
                [
                    'Old Tower Rd',
                    'Olde Towne Road · Lynnfield',
                    'Awaiting crew · Earlier wire report',
                    'Pine Street crew',
                ],
                [
                    'Olde Towne Road',
                    'Olde Towne Road · Lynnfield',
                    'Awaiting crew · Earlier wire report',
                    '100+ hours without power',
                ],
                [
                    'Elm at Orchard',
                    'Elm St & Orchard Dr · North Reading',
                    'Earlier tree crew plan',
                    '24–72 hours',
                ],
                [
                    'Lafayette Reading',
                    'Main St & Lafayette Rd · Reading',
                    'Earlier tree crew plan',
                    'Possible side street',
                ],
                [
                    'Heritage Lynnfield',
                    'Heritage Lane · Lynnfield',
                    'Restored · RMLD',
                    'Nearby · 34 customers out',
                ],
                [
                    'Grove St at Franklin St',
                    'Grove St & Franklin St · Reading',
                    'Restored · RMLD',
                    '8:02 AM',
                ],
                [
                    'Wells Rd',
                    'Wells Road · Reading',
                    'Wires reported',
                    '90+ hours without power',
                ],
                [
                    'Orchard Lane Lynnfield',
                    'Orchard Lane · Lynnfield',
                    'Restored · RMLD',
                    'Baldwin Lane',
                ],
                [
                    'Baldwin Lane',
                    'Baldwin Lane · Lynnfield',
                    'Restored · RMLD',
                    'individual reconnection request',
                ],
                [
                    'Meade Rd',
                    'Meade Road · North Reading',
                    'No report for this street',
                    'Power status is unknown',
                ],
                [
                    'Linnea Lane',
                    'Linnea Lane · Reading',
                    'Earlier report · Power unknown',
                    '7:43 AM',
                ],
                [
                    'Oakdale Road',
                    'Oakdale Road area near Lee Rd · North Reading',
                    'Restored · RMLD',
                    'Oakdale area restored',
                ],
                ['Tappan', 'Tappan Way · Lynnfield', 'Line crew assigned', 'Verizon set'],
                ['Hutchins', 'Hutchins Circle · Lynnfield', 'Awaiting crew', 'Tappan crew'],
                [
                    'Pine St Lynnfield',
                    'Pine Street · Lynnfield',
                    'Work in progress',
                    'Olde Towne',
                ],
                ['Apple Hill', 'Apple Hill area · Lynnfield', 'Restored · RMLD', 'Cider'],
            ]) {
                await search(q);
                assert.equal(await p.locator('#place').innerText(), label);
                assert.equal(await p.locator('#status').innerText(), status);
                assert.ok((await p.locator('#info').innerText()).includes(fragment), q);
                if (q === 'Navillus Rd') {
                    assert.doesNotMatch(
                        await p.locator('#plan').innerText(),
                        /Case #12623/
                    );
                }
                if (q === 'Wells Rd') {
                    assert.ok(await p.locator('.safety').isVisible());
                    assert.match(
                        await p.locator('#note').innerText(),
                        /RMLD gave no repair date for Wells Road/
                    );
                }
                if (q === 'Westward Circle') {
                    assert.doesNotMatch(
                        await p.locator('#info').innerText(),
                        /Work in progress/
                    );
                    await p.screenshot({ path: 'source/back-' + width + '.png' });
                }
                await activate('#home');
            }

            for (const [q, place, fragment] of [
                ['Applegate Ln', 'Apple Gate Lane · Reading', 'Restored · RMLD'],
                ['Deborah Dr', 'Deborah Drive · Reading', 'Restored · RMLD'],
                ['Covey Hill', 'Covey Hill Road · Reading', 'Restored · RMLD'],
                ['Marla Ln', 'Marla Lane · Reading', 'some homes'],
                ['Southwick Rd', 'Southwick Road · North Reading', 'Reply time unknown'],
            ]) {
                await search(q);
                assert.equal(await p.locator('#place').innerText(), place);
                assert.ok((await p.locator('#info').innerText()).includes(fragment));
                await activate('#home');
            }

            // Zoom controls and direct links

            const zoom = () => p.evaluate(() => camera.z);
            const min = await zoom();
            await activate('#plus');
            await p.waitForFunction(z => camera.z > z, min);
            await activate('#minus');
            await p.waitForFunction(z => camera.z <= z * 1.001, min);
            assert.equal(await p.locator('#date a').getAttribute('href'), '#planned');
            await p.goto(app + '#planned');
            await p.locator('.route-key').waitFor({ state: 'visible' });
            assert.equal(await p.locator('.pin').count(), 1);
            await p.reload();
            await p.locator('.route-key').waitFor({ state: 'visible' });
            assert.equal(await p.locator('.pin').count(), 1);
            await p.close();
        }
        assert.deepEqual(errors, []);
    } finally {
        await b.close();
    }
})().catch(err => {
    console.error(err);
    process.exitCode = 1;
});
