export const EXTRACTOR_EPOCH = 1;
export const FILE_EXTRACTOR_EPOCH = 1;
export const DOCUMENT_EPOCH = EXTRACTOR_EPOCH * 1000 + FILE_EXTRACTOR_EPOCH;
export const OCR_EPOCH = 1;
export const OCR_PACK = 'tessdata_fast-65727574';
export const OCR_LANGS = ['eng', 'por', 'rus', 'fra', 'deu'] as const;
export type OcrLang = (typeof OCR_LANGS)[number];
