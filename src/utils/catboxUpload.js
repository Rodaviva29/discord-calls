const { Catbox } = require('node-catbox');

async function uploadToCatbox(filePath, apiKey) {
    const catbox = new Catbox(apiKey);
    try {
        const url = await catbox.uploadFile({ path: filePath });
        return { url, error: null };
    } catch (err) {
        console.error('❌ [Catbox] Upload failed:', err);
        return { url: null, error: err?.message || String(err) };
    }
}

module.exports = uploadToCatbox;
