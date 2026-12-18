import { Router } from 'express';
import { getObject, verifyKeySig } from '../storage.js';

export const filesRouter = Router();

filesRouter.get(/^\/(rooms\/[0-9a-f-]{36}\/[0-9a-f-]{36}(?:\.[a-z0-9]{1,8})?)$/, async (req, res) => {
  const key = (req.params as unknown as string[])[0];
  if (!verifyKeySig(key, String(req.query.sig ?? ''))) return res.status(403).end();
  try {
    const obj = await getObject(key);
    res.setHeader('Content-Type', obj.mime);
    res.setHeader('Content-Length', String(obj.size));
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!/^(image|video|audio)\//.test(obj.mime)) res.setHeader('Content-Disposition', 'attachment');
    obj.stream.pipe(res);
  } catch {
    res.status(404).end();
  }
});
