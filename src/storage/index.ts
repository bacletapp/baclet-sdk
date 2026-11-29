import { getBaclet } from "../index.js";
import type {
  BacletClient,
  BacletStorage,
  StorageObject,
} from "../index.js";

export interface StorageHandle {
  readonly client: BacletClient;
  readonly service: BacletStorage;
}

export interface StorageReference {
  readonly storage: StorageHandle;
  readonly bucket?: string;
  readonly path: string;
}

export interface UploadMetadata {
  contentType?: string;
  fileName?: string;
  visibility?: "public" | "private";
}

export interface UploadResult {
  ref: StorageReference;
  metadata: StorageObject;
}

export function getStorage(client: BacletClient = getBaclet()): StorageHandle {
  return { client, service: client.storage };
}

export function ref(storage: StorageHandle, path: string): StorageReference {
  return {
    storage,
    bucket: storage.client.storageBucket,
    path: path.replace(/^\/+|\/+$/g, ""),
  };
}

export async function uploadBytes(
  reference: StorageReference,
  file: Blob,
  metadata: UploadMetadata = {},
): Promise<UploadResult> {
  const uploaded: StorageObject = await reference.storage.service.upload({
    bucket: reference.bucket,
    key: reference.path,
    file,
    fileName: metadata.fileName ?? (file as File).name,
    contentType: metadata.contentType ?? file.type,
    visibility: metadata.visibility ?? "public",
    sizeBytes: file.size,
  });

  return {
    ref: reference,
    metadata: uploaded,
  };
}

export async function getDownloadURL(reference: StorageReference): Promise<string> {
  const download = await reference.storage.service.download({
    bucket: reference.bucket,
    key: reference.path,
  });

  return download.url;
}

export async function deleteObject(reference: StorageReference): Promise<void> {
  await reference.storage.service.remove({
    bucket: reference.bucket,
    key: reference.path,
  });
}
