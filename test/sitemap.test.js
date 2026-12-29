import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import express from 'express';
import expressServer from '../lib/expressServer.js';
import PageManager from '../lib/PageManager.js';
import RobotsManager from '../lib/RobotsManager.js';
import SitemapManager from '../lib/SitemapManager.js';

// Compare the entire document, allowing changes to indentation between tags.
function assertSitemap(xml, entries, base = '!BASE_URL!') {
    const urls = entries.map(([path, date]) =>
        `<url><loc>${base}/${path}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`
    );
    assert.equal(xml.trimEnd().replace(/>\s+</g, '><'),
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        urls.join('') + '</urlset>');
}

test('only sitemap.xml is managed', async () => {
    assert.deepEqual(await new SitemapManager().getManagedPaths({}), ['sitemap.xml']);
});

test('only HTML paths appear, with directory indexes and encoded URL segments', async () => {
    const manager = new SitemapManager();
    const paths = [
        'index.html', 'docs/index.html', 'docs/myindex.html', 'index.fr.html',
        `café & tea/50% <"it's">?#.html`, '!BASE_URL!.html',
        'logo.svg', 'robots.txt', 'sitemap.xml'
    ];
    const [sitemap] = await manager.getManagedPaths({});
    assertSitemap(await manager.build({}, sitemap, { paths }), [
        [''], ['docs/'], ['docs/myindex.html'], ['index.fr.html'],
        ['caf%C3%A9%20%26%20tea/50%25%20%3C%22it%27s%22%3E%3F%23.html'],
        ['%21BASE_URL%21.html']
    ]);
    assertSitemap(await manager.build({}, sitemap, { paths: [] }), []);
});

test('robots.txt preserves crawler rules and advertises the XML sitemap', async () => {
    const robots = { rules: [{ userAgent: '*', crawlers: [{ type: 'Allow', path: '/' }] }] };
    assert.equal(await new RobotsManager().build({ robots }, 'robots.txt'),
        'User-agent: *\nAllow: /\n\nSitemap: !BASE_URL!/sitemap.xml\n');
});

function project(t) {
    const original = process.cwd();
    const dir = mkdtempSync('/tmp/lesta-');
    t.after(() => {
        process.chdir(original);
        rmSync(dir, { recursive: true, force: true });
    });
    process.chdir(dir);
    mkdirSync('views');
    return dir;
}

const initial = '2022-01-02T03:04:05-04:00';
const localized = '2023-05-06T07:08:09+02:00';
const latest = '2024-09-10T11:12:13+08:00';

function repository(t) {
    const cwd = project(t);
    function git(args, date) {
        execFileSync('git', args, {
            cwd,
            env: {
                GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
                GIT_AUTHOR_DATE: initial, GIT_COMMITTER_DATE: date
            }
        });
    }
    git(['init', '-q', '--template=']);
    return function commit(date, files) {
        for (const [file, content] of Object.entries(files)) {
            if (content === null) git(['rm', '--cached', '--', file]);
            else {
                writeFileSync(file, content);
                git(['--literal-pathspecs', 'add', '--', file]);
            }
        }
        git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
            'commit', '-qm', 'Update fixture'], date);
    };
}

test('without a Git repository the page remains listed without a date', async t => {
    const dir = project(t);
    const source = join(dir, 'views/index.pug');
    writeFileSync(source, 'synthetic');
    const sources = new Map([['index.html', source]]);
    const xml = await new SitemapManager().build({}, 'sitemap.xml', { paths: ['index.html'], sources });
    assertSitemap(xml, [['']]);
});

test('Git dates use literal tracked files and ignore untracked files with old history', async t => {
    const commit = repository(t);
    commit(initial, { 'views/-a [x]*.pug': 'first', 'views/old.pug': 'old' });
    commit(latest, { 'views/-a xyz.pug': 'other', 'views/old.pug': null });
    writeFileSync('views/new.pug', 'untracked');
    const sources = new Map([
        ['one.html', 'views/-a [x]*.pug'], ['two.html', 'views/-a xyz.pug'],
        ['old.html', 'views/old.pug'], ['new.html', 'views/new.pug']
    ]);
    const xml = await new SitemapManager().build({}, 'sitemap.xml', { paths: [...sources.keys()], sources });
    assertSitemap(xml, [['one.html', initial], ['two.html', latest], ['old.html'], ['new.html']]);
});

test('suffix, subdirectory and default routes use the view chosen for each language', async t => {
    const commit = repository(t);
    commit(initial, { 'views/index.pug': 'fallback', 'views/index.fr.pug': 'old' });
    commit(localized, { 'views/index.fr.pug': 'localized' });
    commit(latest, { 'views/index.en.pug': 'default' });
    writeFileSync('views/index.it.pug', 'untracked localization');
    const pages = new PageManager();
    const sitemap = new SitemapManager();
    async function check(translationStrategy, enableDefaultLanquage, entries) {
        const config = {
            viewsDir: 'views', languages: ['en', 'fr', 'de', 'it'], translationStrategy, enableDefaultLanquage
        };
        const sources = new Map();
        const paths = await pages.getManagedPaths(config, sources);
        assert.deepEqual(await pages.getManagedPaths(config), paths);
        assertSitemap(await sitemap.build(config, 'sitemap.xml', { paths, sources }), entries);
    }
    await check('suffix', false, [
        ['index.en.html', latest], ['index.fr.html', localized], ['index.de.html', initial], ['index.it.html']
    ]);
    await check('subdir', true, [['', latest], ['fr/', localized], ['de/', initial], ['it/']]);
    await check(null, false, [['', latest]]);
});

test('Express serves the XML and other paths without opening a socket', async t => {
    const commit = repository(t);
    commit(initial, { 'views/index.pug': 'synthetic' });
    commit(latest, { 'guide.md': 'synthetic guide' });
    const config = { staticDir: 'static', viewsDir: 'views', languages: [], robots: { rules: [] } };
    const custom = {
        async getManagedPaths(config, sources) {
            sources?.set('guide.html', 'guide.md');
            return ['custom.html', 'guide.html'];
        },
        async build() { return '!CURRENT_URL!'; }
    };
    let app;
    t.mock.method(console, 'log', () => {});
    t.mock.method(express.application, 'listen', function (port, host, ready) {
        app = this;
        ready();
    });
    await expressServer(config, [custom, new PageManager(), new RobotsManager(), new SitemapManager()]);

    function request(url, host = 'example.test:8080') {
        return new Promise((resolve, reject) => {
            const req = new IncomingMessage(new Duplex());
            req.method = 'GET';
            req.url = url;
            req.headers.host = host;
            const res = new ServerResponse(req);
            res.end = body => resolve({
                status: res.statusCode, type: res.getHeader('Content-Type'), body: body.toString()
            });
            app.handle(req, res, reject);
        });
    }

    const xml = await request('/sitemap.xml');
    assert.equal(xml.status, 200);
    assert.match(xml.type, /^application\/xml\b/);
    const entries = [['custom.html'], ['guide.html', latest], ['', initial]];
    assertSitemap(xml.body, entries, 'http://example.test:8080');
    assertSitemap((await request('/sitemap.xml', 'a&b.test')).body, entries, 'http://a&amp;b.test');
    assert.equal((await request('/robots.txt')).body, 'Sitemap: http://example.test:8080/sitemap.xml\n');
    assert.equal((await request('/custom.html')).body, 'http://example.test:8080/custom.html');
    assert.equal((await request('/sitemap.txt')).status, 404);
});

test('Nginx build writes the sitemap and configures placeholder substitution', async t => {
    const commit = repository(t);
    commit(initial, { 'views/index.pug': 'synthetic' });
    commit(localized, { 'views/index.fr.pug': 'localized' });
    // The Nginx builder captures the site working directory on import.
    const { generators, getConfiguration, getManagers } = await import('../config/configurator.js');
    const config = {
        ...await getConfiguration(), viewsDir: 'views', languages: ['en', 'fr'],
        translationStrategy: 'subdir', enableDefaultLanquage: true
    };
    const managers = getManagers();
    managers[0].pageRenderer = async (config, page, lang) => `<html><body>${lang}</body></html>`;
    await generators.nginx(config, managers);

    const read = path => readFileSync(join('build', path), 'utf8');
    assertSitemap(read('www/sitemap.xml'), [['', initial], ['fr/', localized]]);
    assert.match(read('www/robots.txt'), /Sitemap: !BASE_URL!\/sitemap\.xml\n$/);
    assert.match(read('www/fr/index.html'), /<body>fr<\/body>/);
    const nginx = read('nginx.conf');
    assert.match(nginx, /sub_filter_types text\/plain application\/xml text\/xml;/);
    assert.match(nginx, /sub_filter_once off;/);
    assert.match(nginx, /sub_filter '!BASE_URL!'\s+'\$initial_scheme:\/\/\$host';/);
});
