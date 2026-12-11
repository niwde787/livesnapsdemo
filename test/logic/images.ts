// Image uploads (Wave 3, SEC-08).
// Player photos and logos are re-drawn on a canvas before they are stored. That removes EXIF
// metadata (including GPS location from phone photos of children) and keeps each image small:
// photos are copied into every week document, which has a 1 MiB size limit.

const MAX_INPUT_BYTES = 20 * 1024 * 1024;

export class ImageUploadError extends Error {}

const loadImage = (file: File): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new ImageUploadError('That file could not be read as an image.')); };
    img.src = url;
});

/**
 * Read an image file, scale it to fit maxSize x maxSize, and return a data URL.
 * Player photos: JPEG. Logos: PNG, to keep transparency.
 */
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i;

export const imageFileToDataUrl = async (
    file: File,
    { maxSize = 256, format = 'image/jpeg', quality = 0.75 }: { maxSize?: number; format?: 'image/jpeg' | 'image/png'; quality?: number } = {},
): Promise<string> => {
    // Some phones report HEIC files with an empty type; let decoding decide for image extensions. W3-R-07
    if (!file.type.startsWith('image/') && !(file.type === '' && IMAGE_EXT.test(file.name))) {
        throw new ImageUploadError('Please choose an image file.');
    }
    if (file.size > MAX_INPUT_BYTES) throw new ImageUploadError('That image is too large (20 MB max).');
    const img = await loadImage(file);
    const scale = Math.min(1, maxSize / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageUploadError('This browser could not process the image.');
    if (format === 'image/jpeg') {
        ctx.fillStyle = '#ffffff'; // JPEG has no transparency
        ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL(format, quality);
};

/**
 * SVG logos stay SVG (they're vector, and SVG has no EXIF data): sanitized, then stored as a
 * data URL. Converting them to PNG made small logos blurry. W3-R-03
 */
export const svgFileToDataUrl = async (file: File, sanitize: (svg: string) => string): Promise<string> => {
    if (file.size > 200 * 1024) throw new ImageUploadError('That SVG is too large (200 KB max). Export the logo as PNG instead.');
    const clean = sanitize(await file.text());
    if (!clean) throw new ImageUploadError('That file is not a valid SVG.');
    const bytes = new TextEncoder().encode(clean);
    let binary = '';
    bytes.forEach(b => { binary += String.fromCharCode(b); });
    return `data:image/svg+xml;base64,${btoa(binary)}`;
};
