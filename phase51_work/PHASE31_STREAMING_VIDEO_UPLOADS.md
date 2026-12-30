# Phase 31 — End-to-End Streaming Video Uploads

## Changes
- Added `POST /api/videos/admin/upload-stream`, which accepts the video as the raw HTTP request body instead of multipart `FormData`.
- The route validates metadata, MIME type, declared content length, 2 GiB maximum size, stage/subject relationship, and duration before creating the video row.
- The request body stream is passed directly to `uploadStreamToBunny`; the API does not call `formData()`, `arrayBuffer()`, or `Buffer.from()` for this video path.
- The teacher upload screen now sends the selected `File` directly with `XMLHttpRequest`, preserving upload progress while avoiding multipart packaging.
- The shared frontend `VideoAPI.adminUpload` helper uses the streaming endpoint as well.
- Existing multipart `/admin/upload` remains temporarily for backward compatibility; it is still a buffered path and should be retired after all clients move to the streaming endpoint.
- On upstream failure, the video row is marked `error` and the partial Bunny object is best-effort deleted.

## Runtime requirements
- Nginx must keep `client_max_body_size 2G` and `proxy_request_buffering off` for `/api/`.
- Bunny Storage credentials and storage-zone settings must be valid.
- The browser must send a supported file extension: MP4, MOV, or WebM.

## Verification
- Static source scan confirms the new route streams `c.req.raw.body` and does not parse multipart form data.
- TypeScript source syntax transpilation and teacher JavaScript syntax check are run for the release.
- Real multi-gigabyte upload, disconnect/retry, and Bunny credentials tests require the production-like environment and were not executed here.
