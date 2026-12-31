import sharp from 'sharp';
import { AppError } from '../../lib/errors.ts';
import { detectImageType, type ImageType } from './image-storage.ts';

const MAX_PIXELS = 40_000_000;
/** Larger than any place the shop shows an image, also on sharp screens. */
const MAX_SIDE = 2_000;

/**
 * Writes the image again from its pixels. This leaves out everything hidden in
 * the file, such as where a phone photo was taken, and refuses files that only
 * look like images.
 */
export async function cleanImage(data: Buffer): Promise<{ data: Buffer; type: ImageType }> {
  const type = detectImageType(data);
  if (!type) throw new AppError('VALIDATION_ERROR', 'Upload a JPEG, PNG or WebP image of up to 2 MB.');
  try {
    const image = sharp(data, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .autoOrient() // First: the rotation is part of what is left out.
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
    const written = type === 'jpg' ? image.jpeg({ quality: 88 }) : type === 'png' ? image.png() : image.webp({ quality: 88 });
    return { data: await written.toBuffer(), type };
  } catch (err) {
    throw new AppError('VALIDATION_ERROR', 'This image is damaged or too large. Try saving it again, or use another one.', undefined, { cause: err });
  }
}
