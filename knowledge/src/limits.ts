/** Fixed wire bounds, extraction limits and output caps. */
/** Maximum original bytes for one import. */
export const FILE_BYTES = 50 * 1024 * 1024
/** Maximum decoded bytes in one browser upload chunk. */
export const CHUNK_BYTES = 512 * 1024
/** Maximum extracted characters retained per source. */
export const EXTRACTED_CHARS = 4_000_000
/** Maximum PDF pages admitted for text extraction. */
export const PDF_PAGES = 200
/** Maximum cumulative bytes of uncompressed Office XML parts. */
export const OFFICE_XML_BYTES = 24 * 1024 * 1024
/** Maximum entries in one Office container. */
export const OFFICE_ENTRY_COUNT = 12_000
/** Maximum characters in one source viewer window. */
export const SOURCE_WINDOW_CHARS = 12_000
/** Admitted file extensions after lowercasing. */
export const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.csv', '.pdf', '.docx', '.xlsx', '.pptx']
