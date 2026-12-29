import { join } from 'node:path';
import { commonConf, extractPathLanguage, loadTranslation, mergeTranslation } from './i18n.js';
import PathManager from './PathManager.js'
import Page from './Page.js';
import pugPageLister from './pugPageLister.js';
import pugPageRenderer from './pugPageRenderer.js';

/**
 * @callback pageLister List the website pages
 * @param {import('../config/configurator.js').Configuration} configuration The configuration
 * @returns {Promise<Page[]>}
 */

/**
 * @callback pageRenderer Render a website page
 * @param {import('../config/configurator.js').Configuration} configuration The configuration
 * @param {Page} page The page to render
 * @param {string | undefined} language The page language
 * @param {any} translation The language translation
 * @param {any} renderOptions The page render options
 * @returns {Promise<string>}
 */

export default class PageManager extends PathManager {
    /**
     * @type {Page[]}
     */
    #_pages;

    /**
     * @param {pageLister} pageLister The website page lister
     * @param {pageRenderer} pageRenderer The website page renderer
     */
    constructor(pageLister = pugPageLister, pageRenderer = pugPageRenderer) {
        super();
        this.pageLister = pageLister;
        this.pageRenderer = pageRenderer;
    }

    /**
     * Gets the managed paths
     * @param {import('../config/configurator.js').Configuration} configuration
     * @param {Map<string, string>} [sources] Output paths and their source files
     * @returns {Promise<string[]>}
     */
    async getManagedPaths(configuration, sources) {
        this.#_pages = await this.pageLister(configuration);
        const { languages, translationStrategy, enableDefaultLanquage } = configuration;
        const localized = languages.length > 0 && ['subdir', 'suffix'].includes(translationStrategy);
        const variants = localized ? languages : [languages[0]];

        return variants.flatMap((lang, i) => this.#_pages.map(page => {
            let path = page.path;
            if (localized && !(i === 0 && enableDefaultLanquage)) {
                path = translationStrategy === 'subdir'
                    ? `${lang}/${path}`
                    : path.replace(/(^.*[^/]+)([.][a-z0-9]+)$/, `$1.${lang}$2`);
            }
            if (sources && path.endsWith('.html')) {
                const view = page.getView?.(lang);
                if (view) sources.set(path, join(configuration.viewsDir, view));
            }
            return path;
        }));
    }

    /**
     * Builds the content of the given file
     * @param {import('../config/configurator.js').Configuration} configuration 
     * @param {string} path 
     * @param {*} options 
     */
    async build(configuration, path, options) {
        const pathLanguage = extractPathLanguage(configuration, path);

        if (!pathLanguage.language) {
            if (!configuration.translationStrategy && options.request) {
                pathLanguage.language = options.request.query.lang;
                // TODO: manage favorite language
            }
            pathLanguage.language = pathLanguage.language || configuration.languages[0];
        }

        const pageMap = Object.fromEntries(
            this.#_pages
                .filter(p => p.path.endsWith('.html'))
                .map(p => [p.href, p])
        );
        const page = this.#_pages.find(p => p.path == pathLanguage.path);
        let translation = null;
        options = { ...options, pages: this.#_pages, pageMap, request: undefined };
        if (options.translations) {
            translation = options.translations.get(pathLanguage.language || commonConf);
        }
        else {
            const pCommon = loadTranslation(configuration.i18nDir, commonConf);
            const pTranslation = loadTranslation(configuration.i18nDir, pathLanguage.language);
            translation = mergeTranslation(configuration.languages, pathLanguage.language, await pCommon, await pTranslation);
        }

        return await this.pageRenderer(configuration, page, pathLanguage.language, translation, options);
    }
}
