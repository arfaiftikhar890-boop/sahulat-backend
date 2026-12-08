import { v2 as cloudinary } from 'cloudinary';
import { env } from './env.js';

const { cloudName, apiKey, apiSecret } = env.cloudinary;
export const cloudinaryReady = () => Boolean(cloudName && apiKey && apiSecret);
if (cloudinaryReady()) cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

// Upload an in-memory buffer. Sensitive documents (CNIC, certificates) use Cloudinary's
// "authenticated" delivery type, so their URL is useless without a server-signed link.
export function uploadBuffer(buffer, { folder, authenticated = false }) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'auto', type: authenticated ? 'authenticated' : 'upload' },
      (err, r) => (err ? reject(err) : resolve({
        url: r.secure_url, publicId: r.public_id, resourceType: r.resource_type, format: r.format, deliveryType: authenticated ? 'authenticated' : 'upload',
      }))
    );
    stream.end(buffer);
  });
}

// Signed URL so admins can open private documents.
export function signedDocUrl(doc) {
  if (doc.deliveryType !== 'authenticated') return doc.url;
  try {
    return cloudinary.url(doc.publicId, {
      resource_type: doc.resourceType, type: 'authenticated', sign_url: true, secure: true,
      ...(doc.resourceType === 'image' && doc.format ? { format: doc.format } : {}),
    });
  } catch { return doc.url; }
}
