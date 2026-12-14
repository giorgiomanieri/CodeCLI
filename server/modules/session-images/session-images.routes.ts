import express, { type Request, type Response } from 'express';

import { asyncHandler } from '@/shared/utils.js';
import { sessionImagesService, type SessionImagesService } from '@/modules/session-images/services/session-images.service.js';

const readQueryString = (value: unknown): string | null =>
  (typeof value === 'string' && value.trim() ? value : null);

/**
 * `GET /?sessionId=&path=`: streams an image file a session's transcript
 * names, for the chat's inline image previews. Mounted behind
 * authenticateToken at /api/session-images by server/index.ts; the tests
 * mount it with a stubbed service.
 */
export function createSessionImagesRouter(service: SessionImagesService = sessionImagesService) {
  const router = express.Router();

  router.get('/', asyncHandler(async (req: Request, res: Response) => {
    const sessionId = readQueryString(req.query.sessionId);
    const requestedPath = readQueryString(req.query.path);
    if (!sessionId || !requestedPath) {
      res.status(400).json({ error: 'sessionId and path are required' });
      return;
    }

    const image = await service.findSessionImage(sessionId, requestedPath);
    if (image.status === 'unsupported_type') {
      res.status(400).json({ error: 'Only png, jpg, jpeg, gif and webp images are served' });
      return;
    }
    if (image.status === 'not_found') {
      res.status(404).json({ error: 'Image not found' });
      return;
    }

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Content-Length', String(image.size));
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const stream = image.open();
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).end();
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  }));

  // Audio and video: same access rules, but sendFile answers Range requests
  // (206) so the player can seek, and nothing is read into memory.
  router.get('/media', asyncHandler(async (req: Request, res: Response) => {
    const sessionId = readQueryString(req.query.sessionId);
    const requestedPath = readQueryString(req.query.path);
    if (!sessionId || !requestedPath) {
      res.status(400).json({ error: 'sessionId and path are required' });
      return;
    }

    const media = await service.findSessionMedia(sessionId, requestedPath);
    if (media.status === 'unsupported_type') {
      res.status(400).json({ error: 'Only mp3, wav, ogg, m4a, aac, flac, opus, mp4, webm, mov and m4v files are served' });
      return;
    }
    if (media.status === 'not_found') {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    res.setHeader('Content-Type', media.contentType);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // dotfiles: a transcript can name a file under a dot folder (.claude, .cache).
    res.sendFile(media.filePath, { dotfiles: 'allow' }, (error) => {
      if (error && !res.headersSent) {
        res.status(404).end();
      }
    });
  }));

  return router;
}
