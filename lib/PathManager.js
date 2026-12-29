export default class PathManager {
    /**
     * Gets the managed paths
     * @param {import('../config/configurator.js').Configuration} configuration
     * @param {Map<string, string>} [sources] Optional map to populate with output paths and their source files
     * @returns {Promise<string[]>}
     */
    getManagedPaths(configuration, sources) {
        return Promise.resolve([]);
    }

    /**
     * Builds the content of the given file
     * @param {import('../config/configurator.js').Configuration} configuration 
     * @param {string} path 
     * @param {*} options 
     * @returns {Promise<string>}
     */
    build(configuration, path, options) {
        throw new Error("Not implemented");
    }
}
