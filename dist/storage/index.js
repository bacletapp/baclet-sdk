import { getBaclet } from "../index.js";
export function getStorage(client = getBaclet()) {
    return { client, service: client.storage };
}
export function ref(storage, path) {
    return {
        storage,
        bucket: storage.client.storageBucket,
        path: path.replace(/^\/+|\/+$/g, ""),
    };
}
export async function uploadBytes(reference, file, metadata = {}) {
    const uploaded = await reference.storage.service.upload({
        bucket: reference.bucket,
        key: reference.path,
        file,
        fileName: metadata.fileName ?? file.name,
        contentType: metadata.contentType ?? file.type,
        visibility: metadata.visibility ?? "public",
        sizeBytes: file.size,
    });
    return {
        ref: reference,
        metadata: uploaded,
    };
}
export async function getDownloadURL(reference) {
    const download = await reference.storage.service.download({
        bucket: reference.bucket,
        key: reference.path,
    });
    return download.url;
}
export async function deleteObject(reference) {
    await reference.storage.service.remove({
        bucket: reference.bucket,
        key: reference.path,
    });
}
