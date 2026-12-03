const { readFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');

/** Only the versioned manifest can select files from the previous release. */
module.exports = async function readVendorCache(library, filename, expected) {
    const root = process.env.PIONEER_VENDOR_CACHE;
    if (!root) return null;
    try {
        const bytes = await readFile(path.join(root, library, filename));
        return createHash('sha256').update(bytes).digest('hex') === expected ? bytes : null;
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EACCES') return null;
        throw error;
    }
};
