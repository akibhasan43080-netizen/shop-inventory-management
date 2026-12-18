import JsBarcode from 'jsbarcode';
import { computeCode128RenderConfig, TagLayoutFormat } from './tagLayout';
import { sanitizeCode128BarcodeValue } from './sku';

export interface CachedBarcodeSvgParams {
  code: string;
  format: TagLayoutFormat;
  isStacked: boolean;
  isSample: boolean;
  isRollTag?: boolean;
}

const MAX_SVG_CACHE_ENTRIES = 600;
const svgMarkupCache = new Map<string, string>();

/**
 * Deterministic cache key for a rendered Code-128 SVG barcode.
 * Multiple physical copies of the same SKU share the exact same key and reuse
 * one pre-rendered SVG string instead of re-running JsBarcode hundreds of times.
 */
export function buildBarcodeSvgCacheKey(params: CachedBarcodeSvgParams): string {
  const clean = sanitizeCode128BarcodeValue(params.code);
  return [
    clean,
    params.format,
    params.isStacked ? '1' : '0',
    params.isSample ? '1' : '0',
    params.isRollTag ? '1' : '0',
  ].join('|');
}

/**
 * Renders and caches crisp Code-128 / Code-128C SVG markup on a detached SVG element.
 * Avoids running JsBarcode inside 900+ live DOM cards synchronously on tab switch.
 */
export function getCachedCode128SvgMarkup(params: CachedBarcodeSvgParams): string {
  const printableCode = sanitizeCode128BarcodeValue(params.code);
  if (!printableCode || typeof document === 'undefined') return '';

  const key = buildBarcodeSvgCacheKey({ ...params, code: printableCode });
  const hit = svgMarkupCache.get(key);
  if (hit) {
    return hit;
  }

  const codeCfg = computeCode128RenderConfig({
    code: printableCode,
    format: params.format,
    isStacked: params.isStacked,
    isSample: params.isSample,
    isRollTag: params.isRollTag,
  });

  try {
    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svgEl, printableCode, {
      format: codeCfg.barcodeFormat,
      width: codeCfg.width,
      height: codeCfg.height,
      displayValue: false,
      margin: 0,
      marginLeft: codeCfg.margin,
      marginRight: codeCfg.margin,
      marginTop: codeCfg.marginTop,
      marginBottom: codeCfg.marginBottom,
      background: params.isSample ? '#FFFBEB' : '#ffffff',
      lineColor: params.isSample ? '#78350F' : '#000000',
    });
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svgEl.setAttribute('shape-rendering', 'geometricPrecision');
    svgEl.setAttribute('class', 'max-w-full h-auto shrink-0');

    const markup = svgEl.outerHTML;
    if (svgMarkupCache.size >= MAX_SVG_CACHE_ENTRIES) {
      const oldestKey = svgMarkupCache.keys().next().value;
      if (oldestKey !== undefined) {
        svgMarkupCache.delete(oldestKey);
      }
    }
    svgMarkupCache.set(key, markup);
    return markup;
  } catch (err) {
    console.warn('JsBarcode render warning for code:', printableCode, err);
    return '';
  }
}

export function clearBarcodeSvgCache(): void {
  svgMarkupCache.clear();
}
