const { chromium } = require('playwright');
const fs = require('fs');
process.chdir(require('path').dirname(__dirname));
const assert = require('assert/strict');

const { pathToFileURL } = require('url');
(async () => {
    const b = await chromium.launch({ channel: 'chrome', headless: true });
    try {
        const p = await b.newPage({
            viewport: { width: 1350, height: 930 },
            offline: true,
            acceptDownloads: true,
        });
        const failures = [];

        p.on('pageerror', e => failures.push('script: ' + e.message));
        p.on('request', req => {
            if (req.url().startsWith('http')) {
                failures.push(req.url());
            }
        });
        await p.goto(pathToFileURL(process.cwd() + '/editor.html').href);
        assert.deepEqual(failures, []);

        const count = require('./reports.json').reports.length;
        assert.equal(count, 95);
        assert.equal(await p.locator('.pin').count(), count);

        // Export the overview and a separate image for each town.

        await p.screenshot({ path: 'source/desktop-check.png' });
        const download = p.waitForEvent('download', { timeout: 6000 });
        await p.locator('#save').click();
        await (await download).saveAs('power-reports.png');

        for (const [id, town] of [
            ['164', 'lynnfield'],
            ['213', 'north-reading'],
            ['246', 'reading'],
            ['342', 'wilmington'],
        ]) {
            await p.locator('#town').selectOption(id);
            const dl = p.waitForEvent('download', { timeout: 6000 });
            await p.locator('#save').click();
            await (await dl).saveAs('power-' + town + '.png');
        }

        // Check pin placement and selection at each viewport size.

        for (const width of [1350, 390, 320]) {
            await p.setViewportSize({ width, height: 895 });
            await p.waitForTimeout(200);
            await p.locator('#fit').click();
            await p.evaluate(() =>
                document.querySelector('.atlas').scrollIntoView({ block: 'start' })
            );
            if (width === 390) {
                await p.screenshot({ path: 'source/mobile-check.png' });
            }
            const issues = await p.evaluate(() => {
                const result = [];
                const el = [...document.querySelectorAll('.pin')];
                if (document.body.scrollWidth > innerWidth) {
                    result.push('body overflow');
                }
                for (const pin of el) {
                    const box = pin.getBoundingClientRect();
                    const x = box.x + box.width / 2;
                    const y = box.y + box.height / 2;
                    if (document.elementFromPoint(x, y) !== pin) {
                        result.push(pin.innerText + ' covered');
                    }
                }
                return result;
            });
            console.log('Checked', width, issues);
            assert.deepEqual(issues, []);

            const matches = await p.evaluate(() => {
                const errors = [];
                for (const row of reports) {
                    document.querySelector('#fit').click();
                    const cluster = [...document.querySelectorAll('.cluster')].find(p =>
                        p.dataset.members.split(',').includes(String(row.id))
                    );
                    if (cluster) {
                        cluster.click();
                    }
                    document.querySelector('.pin[data-id="' + row.id + '"]').click();
                    if (
                        !document.querySelector('#info').textContent.includes(row.label) ||
                        camera.z < 0.3 ||
                        !inFrame(row.xy) ||
                        !document.querySelector('.pin[aria-pressed=true]')
                    ) {
                        errors.push(row.id);
                    }
                }
                document.querySelector('#fit').click();
                return errors;
            });
            assert.deepEqual(matches, []);
            await p.locator('.entry[data-id="8"]').click();
            if (width > 320) {
                await p.screenshot({ path: 'source/zoom-' + width + '.png' });
            }
            await p.locator('#fit').click();
        }

        // Filter by report type and town.

        await p.getByRole('button', { name: 'Questions', exact: true }).click();
        assert.equal(await p.locator('.pin').count(), 7);
        await p.locator('#town').selectOption('213');
        assert.equal(await p.locator('.pin').count(), 6);
        await p.locator('#town').selectOption('342');
        assert.equal(await p.locator('.pin').count(), 0);
        await p.getByRole('button', { name: 'All places' }).click();
        assert.equal(await p.locator('.pin').count(), 10);
        await p.locator('#fit').click();

        for (const name of ['Outages', 'Planned']) {
            assert.equal(await p.getByRole('button', { name, exact: true }).count(), 0);
        }
        for (const [name, n] of [
            ['Wires', 4],
            ['Signals', 3],
            ['RMLD', 80],
            ['Repairs', 14],
            ['Restoration', 62],
        ]) {
            await p.getByRole('button', { name, exact: true }).click();
            const ids = await p
                .locator('.pin')
                .evaluateAll(pins =>
                    pins.flatMap(pin => (pin.dataset.members || pin.dataset.id).split(','))
                );
            assert.equal(new Set(ids).size, n, name);
        }
        await p.setViewportSize({ width: 1300, height: 960 });
        await p.locator('#fit').click();
        await p.evaluate(() => scrollTo(0, 0));
        p.setDefaultTimeout(4500);

        // Zoom, pan and move a pin.

        const cam = () => p.evaluate(() => ({ ...camera }));
        const box = () => p.locator('#map').boundingBox();
        const ini = await cam();
        await p.locator('#plus').click();
        assert.ok((await cam()).z > ini.z);
        await p.locator('#minus').click();

        const rect = await box();
        await p.mouse.move(rect.x + 342, rect.y + 180);
        await p.mouse.wheel(0, -160);
        await p.waitForTimeout(250);
        const wheel = await cam();
        assert.ok(wheel.z > ini.z);
        const [mx, my] = await p.evaluate(() => {
            const box = canvas.getBoundingClientRect();
            for (let x = box.left + 140; x < box.right - 100; x += 30) {
                if (document.elementFromPoint(x, box.top + 165) === canvas) {
                    return [x, box.top + 165];
                }
            }
        });
        await p.mouse.move(mx, my);
        await p.mouse.down();
        await p.mouse.move(mx + 65, my + 45, { steps: 6 });
        await p.mouse.up();
        assert.notEqual((await cam()).x, wheel.x);
        await p.locator('#fit').click();
        await p.locator('.entry[data-id="12"]').click();

        const original = await p.evaluate(() => current.xy);
        await p.getByRole('button', { name: 'Move pin' }).click();
        const next = await p.evaluate(() => {
            const vertices = streets
                .filter(s => s.key === current.key && s.town === current.town)
                .flatMap(s =>
                    s.line.flatMap((x, i) => (i % 2 === 0 ? [[x, s.line[i + 1]]] : []))
                );
            return project(
                vertices.find(
                    pt =>
                        Math.hypot(pt[0] - current.xy[0], pt[1] - current.xy[1]) > 80 &&
                        Math.hypot(pt[0] - current.xy[0], pt[1] - current.xy[1]) < 240
                )
            );
        });
        await p.locator('#map').click({ position: { x: next[0], y: next[1] } });
        await p.locator('#accept').click();
        const moved = await p.evaluate(() => current.xy);
        assert.notDeepEqual(moved, original);
        await p.locator('#undo').click();
        assert.deepEqual(await p.evaluate(() => current.xy), original);
        await p.locator('#add').click();

        await p.locator('#search').fill('Main St Reading');
        await p
            .locator('#results button')
            .filter({ hasText: 'Main Street · Reading' })
            .first()
            .click();
        await p.selectOption('#kind', 'report');
        await p.fill('#public', 'https://example.org/public?fbclid=tracking');
        await p.locator('#accept').click();
        assert.equal(await p.evaluate(() => reports.length), count + 1);
        console.log(
            'Test of map placement',
            await p.evaluate(() => [current.key, current.town, current.xy])
        );

        // Reopen the exported editor page.

        const mapDown = p.waitForEvent('download');
        await p.locator('#saveMap').click();
        const saved = fs.readFileSync(await (await mapDown).path(), 'utf8');
        assert.ok(!saved.includes('?fbclid=tracking'));
        await p.goto('about:blank');
        await p.setContent(saved);
        assert.deepEqual(failures, []);
        assert.equal(await p.locator('.pin').count(), count + 1);
        await p.locator('.pin[data-id="' + (count + 1) + '"]').click();
        assert.equal(await p.evaluate(() => current.key), 'MAIN STREET');
        const viewDownload = p.waitForEvent('download');
        await p.locator('#viewImage').click();
        assert.ok(fs.statSync(await (await viewDownload).path()).size > 10000);
        assert.deepEqual(failures, []);

        console.log('Pan, zoom, movement, placement, save and reopen passed.');
        await p.goto(pathToFileURL(process.cwd() + '/update.html').href);
        await p.fill(
            '#comments',
            [
                'PrivateName · 2h',
                'Still no power on 123 Olde Towne Rd Lynnfield',
                'North Reading Edgewood Apartments status please and thank you?',
                'Martin’s Landing is restored or so I heard',
                'Still no power on 123 Olde Towne Rd Lynnfield',
                'What about upper Elm St in North Reading?',
                'I am in Salem and have no power on Main St',
            ].join('\n')
        );
        await p.click('#reviewBtn');

        const matches = await p
            .locator('.reviewline')
            .evaluateAll(nodes =>
                nodes.map(n => [
                    n.innerText.split('\n')[0],
                    n.querySelector('select').value,
                ])
            );
        console.log(matches);
        assert.deepEqual(
            matches.map(row => row[1]),
            ['report', 'ask', 'mixed', 'ask']
        );
        for (const el of await p.locator('#review input').all()) {
            await el.check();
        }
        await p.fill('#link', 'https://example.org/thread/?fbclid=abcdef');

        const file = p.waitForEvent('download', { timeout: 6000 });
        await p.click('#download');
        const generated = await (await file).path();
        const html = fs.readFileSync(generated, 'utf8');
        assert.ok(
            !html.includes('PrivateName') &&
                !html.includes('123 Olde') &&
                !html.includes('abcdef')
        );
        await p.goto('about:blank');
        await p.setContent(html);
        assert.deepEqual(failures, []);
        assert.deepEqual(
            await p
                .locator('.pin')
                .evaluateAll(pins =>
                    pins.flatMap(p => (p.dataset.members || p.dataset.id).split(',')).sort()
                ),
            ['1', '2', '3', '4']
        );
        await p.locator('.pin[data-id="1"]').click();
        assert.equal(
            await p.locator('#source a').first().getAttribute('href'),
            'https://example.org/thread/'
        );

        // Tap and pinch on a phone.

        const phone = await b.newPage({
            viewport: { width: 390, height: 820 },
            hasTouch: true,
            isMobile: true,
            offline: true,
        });
        phone.on('pageerror', e => failures.push(e.message));
        await phone.goto(pathToFileURL(process.cwd() + '/editor.html').href);
        const group = await phone.evaluate(
            () =>
                [...document.querySelectorAll('.cluster')].find(p =>
                    p.dataset.members.split(',').includes('7')
                )?.dataset.members
        );
        if (group) {
            await phone.locator('.cluster[data-members="' + group + '"]').tap();
        }
        await phone.locator('.pin[data-id="7"]').tap();
        assert.equal(await phone.evaluate(() => current.id), 7);
        await phone.locator('#fit').tap();
        await phone.evaluate(() =>
            document.querySelector('.atlas').scrollIntoView({ block: 'start' })
        );

        const zoomBefore = await phone.evaluate(() => camera.z);
        const mobileBox = await phone.locator('#map').boundingBox();
        const session = await phone.context().newCDPSession(phone);
        const pinch = (type, spread) =>
            session.send('Input.dispatchTouchEvent', {
                type,
                touchPoints: spread
                    ? [-1, 1].map((sign, i) => ({
                          id: i,
                          x: mobileBox.x + 175 + sign * spread,
                          y: mobileBox.y + 160,
                      }))
                    : [],
            });
        await pinch('touchStart', 30);
        await pinch('touchMove', 90);
        await pinch('touchEnd', 0);
        assert.ok((await phone.evaluate(() => camera.z)) > zoomBefore * 2.8);
        console.log('Phone tap and pinch zoom passed.');
        assert.deepEqual(failures, []);
    } finally {
        await b.close();
    }
})().catch(err => {
    console.error(err);
    process.exitCode = 1;
});
