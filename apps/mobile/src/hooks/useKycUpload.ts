/**
 * The KYC document upload handshake, exactly as `kycDto` defines it:
 *
 *   1. POST the type / mime / size / sha256 -> receive a presigned URL and a documentId;
 *   2. PUT the bytes **straight to object storage** with the returned headers;
 *   3. POST a confirmation so the server verifies the sha256 and marks the document
 *      uploaded.
 *
 * The bytes never transit the API (architecture.md storage model), so step 2 uses `fetch`
 * directly against the presigned URL rather than the app's HTTP client: there is no
 * envelope to parse, no Authorization header to send, and attaching our bearer token to a
 * third-party storage host would leak it.
 *
 * The sha256 is computed before the upload because the server verifies it afterwards. It
 * is computed over the file bytes read as base64 then hashed as raw bytes — hashing the
 * base64 *string* would produce a digest the server cannot reproduce from the object.
 */
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';
import { useCallback, useState } from 'react';
import type { KycDocType, KycDocument } from '@corridor/shared';
import { kycApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { messageForCode } from '@/i18n/errors.fr';

export type UploadMime = 'image/jpeg' | 'image/png' | 'image/heic' | 'application/pdf';

export interface LocalAsset {
  readonly uri: string;
  readonly mimeType: UploadMime;
  readonly sizeBytes: number;
}

export interface UseKycUploadResult {
  isUploading: boolean;
  /** 0..1, coarse: request / transfer / confirm. */
  progress: number;
  hasError: boolean;
  errorMessage: string | undefined;
  upload: (type: KycDocType, asset: LocalAsset) => Promise<KycDocument | null>;
  reset: () => void;
}

/** Maximum accepted by `requestUploadUrlRequestSchema`. Checked before the round trip. */
const MAX_BYTES = 15 * 1024 * 1024;

export function useKycUpload(): UseKycUploadResult {
  const [isUploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const upload = useCallback(
    async (type: KycDocType, asset: LocalAsset): Promise<KycDocument | null> => {
      setUploading(true);
      setErrorMessage(undefined);
      setProgress(0);
      try {
        if (asset.sizeBytes <= 0 || asset.sizeBytes > MAX_BYTES) {
          setErrorMessage('Le fichier doit peser moins de 15 Mo.');
          return null;
        }

        const sha256 = await sha256OfFile(asset.uri);
        setProgress(0.2);

        const handshake = await kycApi.requestUploadUrl({
          type,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          sha256,
        });
        setProgress(0.4);

        const blob = await (await fetch(asset.uri)).blob();
        const putResponse = await fetch(handshake.uploadUrl, {
          method: handshake.method,
          headers: handshake.headers,
          body: blob,
        });
        if (!putResponse.ok) {
          setErrorMessage("L'envoi du document a echoue. Reessayez.");
          return null;
        }
        setProgress(0.8);

        const document = await kycApi.confirmUpload(handshake.documentId);
        setProgress(1);
        return document;
      } catch (error: unknown) {
        setErrorMessage(
          isApiError(error) ? messageForCode(error.code) : messageForCode(undefined),
        );
        return null;
      } finally {
        setUploading(false);
      }
    },
    [],
  );

  const reset = useCallback(() => {
    setErrorMessage(undefined);
    setProgress(0);
    setUploading(false);
  }, []);

  return {
    isUploading,
    progress,
    hasError: errorMessage !== undefined,
    errorMessage,
    upload,
    reset,
  };
}

/**
 * sha256 of a local file, hex-encoded lowercase as `requestUploadUrlRequestSchema`
 * requires.
 *
 * The file is read as base64, decoded to bytes, and the **bytes** are hashed via
 * `Crypto.digest`. Hashing the base64 string instead — which `digestStringAsync` would do
 * — yields a digest the server cannot reproduce from the stored object, so the
 * confirmation step would reject every upload.
 */
async function sha256OfFile(uri: string): Promise<string> {
  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const digest = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.SHA256,
    decodeBase64(base64),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Base64 -> bytes. Written out rather than taken from `atob` or `Buffer`: neither is
 * guaranteed present in a Hermes bundle, and silently getting `undefined` here would
 * produce a digest of nothing.
 */
function decodeBase64(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const padding = input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((clean.length * 3) / 4) - padding;
  const bytes = new Uint8Array(byteLength);

  let accumulator = 0;
  let bitsHeld = 0;
  let offset = 0;
  for (const char of clean) {
    const value = BASE64_ALPHABET.indexOf(char);
    if (value < 0) continue;
    accumulator = (accumulator << 6) | value;
    bitsHeld += 6;
    if (bitsHeld >= 8) {
      bitsHeld -= 8;
      if (offset < byteLength) {
        bytes[offset] = (accumulator >> bitsHeld) & 0xff;
        offset += 1;
      }
    }
  }
  return bytes;
}
