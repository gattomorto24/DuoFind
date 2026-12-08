// Web Worker: scarica (se serve) e analizza le foto, calcolando hash e miniatura.
import { imageFeaturesFromBlob, fetchImageBlob } from '../engine/image-features.js';

self.onmessage = async (e) => {
  const { jobId, blob, url, thumb } = e.data;
  try {
    const source = blob || (await fetchImageBlob(url));
    const r = await imageFeaturesFromBlob(source, { thumb: thumb || false });
    self.postMessage({ jobId, ok: true, hashes: r.hashes, thumb: r.thumb, width: r.width, height: r.height });
  } catch (err) {
    self.postMessage({ jobId, ok: false, error: err.message || String(err), code: err.code || 'decode' });
  }
};
