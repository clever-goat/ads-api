export const QUEUE_USER_EXPORT = 'user-export';
export const USER_EXPORTS_BUCKET = 'user-exports';
export const USER_EXPORT_RETENTION_DAYS = 30;
export const USER_EXPORT_SIGNED_URL_TTL_SECONDS = 15 * 60;

/** Per-file size ceiling for media included in the export ZIP. */
export const USER_EXPORT_MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Total size ceiling for media binaries in a single export ZIP. */
export const USER_EXPORT_MAX_TOTAL_BYTES = 500 * 1024 * 1024;
