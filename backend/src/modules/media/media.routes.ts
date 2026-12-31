import express, { Router } from 'express';
import { AppError } from '../../lib/errors.ts';
import { sendOk } from '../../http/responses.ts';
import { cleanImage } from './clean-image.ts';
import { STORAGE_KEY, type ImageStorage } from './image-storage.ts';

/** The body is the image itself, not a form. */
export function createImageUploadRouter(images: ImageStorage): Router {
  const router = Router();
  router.post(
    '/images',
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }),
    async (req, res) => {
      // Another content type leaves the body unread.
      if (!Buffer.isBuffer(req.body)) throw new AppError('VALIDATION_ERROR', 'Upload a JPEG, PNG or WebP image of up to 2 MB.');
      const image = await cleanImage(req.body);
      const storageKey = await images.save(image.data, image.type);
      sendOk(res, { storageKey, url: images.url(storageKey) }, 201);
    },
  );
  return router;
}

/** Names are random and never reused, so browsers may cache images for good. */
export function createMediaRouter(directory: string): Router {
  const router = Router();
  // Only names we generated, whatever else ends up in the directory.
  router.use((req, _res, next) => next(STORAGE_KEY.test(req.path.slice(1)) ? undefined : 'router'));
  router.use(express.static(directory, { index: false, immutable: true, maxAge: '365d', dotfiles: 'ignore' }));
  return router;
}
