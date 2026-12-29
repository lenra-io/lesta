import { execFile } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { promisify } from 'node:util';
import PathManager from './PathManager.js';

export const sitemapPath = 'sitemap.xml';

const execFileAsync = promisify(execFile);
const gitDatePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;

async function lastModified(source) {
    try {
        const options = { cwd: dirname(source) };
        const file = basename(source);
        // A now-untracked file can still have history from a previous deletion.
        await execFileAsync('git', ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', file], options);
        const { stdout } = await execFileAsync('git', [
            '--literal-pathspecs', 'log', '-1', '--no-show-signature', '--format=%cI', '--', file
        ], options);
        const date = stdout.trim();
        return gitDatePattern.test(date) ? date : undefined;
    } catch {
        // Git and repository history are optional.
        return undefined;
    }
}

function urlPath(path) {
    // Encode each segment, including literal exclamation marks in server placeholders.
    return path.replace(/(^|\/)index\.html$/, '$1').split('/')
        .map(segment => encodeURIComponent(segment).replace(/[!'()*]/g,
            char => '%' + char.charCodeAt(0).toString(16).toUpperCase()))
        .join('/');
}

export default class SitemapManager extends PathManager {
    /**
     * Gets the managed paths
     * @param {import('../config/configurator.js').Configuration} configuration 
     * @returns {Promise<string[]>}
     */
    getManagedPaths(configuration) {
        return Promise.resolve([sitemapPath]);
    }

    /**
     * Builds the content of the given file
     * @param {import('../config/configurator.js').Configuration} configuration 
     * @param {string} path 
     * @param {{paths: string[], sources?: Map<string, string>}} options
     */
    async build(configuration, path, { paths, sources }) {
        if (path !== sitemapPath) throw new Error("Not implemented");
        const lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        ];
        const dates = new Map();
        for (const page of paths) {
            if (!page.endsWith('.html')) continue;
            lines.push('  <url>', `    <loc>!BASE_URL!/${urlPath(page)}</loc>`);

            // Several languages can share a single view. Look it up once per sitemap.
            const source = sources?.get(page);
            if (source && !dates.has(source)) dates.set(source, await lastModified(source));
            const date = dates.get(source);
            if (date) lines.push(`    <lastmod>${date}</lastmod>`);
            lines.push('  </url>');
        }
        lines.push('</urlset>');
        return lines.join('\n') + '\n';
    }
}
