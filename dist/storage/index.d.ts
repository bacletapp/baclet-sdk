import type { BacletClient, BacletStorage, StorageObject } from "../index.js";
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
export declare function getStorage(client?: BacletClient): StorageHandle;
export declare function ref(storage: StorageHandle, path: string): StorageReference;
export declare function uploadBytes(reference: StorageReference, file: Blob, metadata?: UploadMetadata): Promise<UploadResult>;
export declare function getDownloadURL(reference: StorageReference): Promise<string>;
export declare function deleteObject(reference: StorageReference): Promise<void>;
