import {
  formatMoney,
  formatPaymentMode,
  formatReceiptLineQty,
  formatReceiptNumber,
  formatReceiptTimestamp,
  formatReceiptTotalQtySummary,
  getReceiptTranslations,
  PopulatedThermalReceiptState,
  ReceiptLanguage,
  resolveActiveReceiptLanguage,
  resolveReceiptItems,
} from './thermalPrint';

export type DirectPrinterTransport = 'usb' | 'serial';

export interface DirectPrinterStatus {
  usbSupported: boolean;
  serialSupported: boolean;
  supported: boolean;
  connected: boolean;
  transport: DirectPrinterTransport | null;
  deviceName: string | null;
  isPrinting: boolean;
}

export interface DirectConnectResult {
  success: boolean;
  cancelled?: boolean;
  deviceName?: string;
  transport?: DirectPrinterTransport;
  error?: string;
}

export interface DirectPrintResult {
  printed: boolean;
  deviceName?: string;
  transport?: DirectPrinterTransport;
  error?: string;
}

interface SerialPortLike {
  readable?: unknown;
  writable?: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  addEventListener?: (type: string, listener: () => void) => void;
}

interface SerialNavigatorLike {
  getPorts: () => Promise<SerialPortLike[]>;
  requestPort: (options?: { filters?: Array<Record<string, unknown>> }) => Promise<SerialPortLike>;
}

interface USBEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
}

interface USBAlternateInterfaceLike {
  interfaceClass: number;
  endpoints: USBEndpointLike[];
}

interface USBInterfaceLike {
  interfaceNumber: number;
  alternates: USBAlternateInterfaceLike[];
}

interface USBConfigurationLike {
  configurationValue: number;
  interfaces: USBInterfaceLike[];
}

interface USBDeviceLike {
  productName?: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration?: USBConfigurationLike | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface?: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: Uint8Array) => Promise<{ status: string }>;
}

interface USBNavigatorLike {
  getDevices: () => Promise<USBDeviceLike[]>;
  requestDevice: (options: { filters: Array<Record<string, unknown>> }) => Promise<USBDeviceLike>;
  addEventListener?: (type: string, listener: (ev: { device?: USBDeviceLike }) => void) => void;
}

// Common thermal POS printer USB Vendor IDs + standard USB Printer Class (0x07)
const THERMAL_USB_FILTERS: Array<Record<string, unknown>> = [
  { classCode: 7 },       // Standard USB Printer Class
  { vendorId: 0x04b8 },   // Epson
  { vendorId: 0x0fe6 },   // Xprinter / ICS Advent
  { vendorId: 0x0483 },   // STMicroelectronics (many 58/80mm POS printers)
  { vendorId: 0x1fc9 },   // NXP / POS thermal
  { vendorId: 0x28e9 },   // GD32 / Rongta
  { vendorId: 0x1a86 },   // WCH CH340 USB-POS
  { vendorId: 0x0416 },   // Winbond / HPRT
  { vendorId: 0x0519 },   // Star Micronics
  { vendorId: 0x1504 },   // Bixolon
  { vendorId: 0x0dd4 },   // Custom Engineering
];

const PREF_TRANSPORT_KEY = 'store_pos_direct_printer_transport_v1';

let activeSerialPort: SerialPortLike | null = null;
let activeUsbDevice: USBDeviceLike | null = null;
let activeUsbEndpoint: { interfaceNumber: number; endpointNumber: number } | null = null;
let activeTransport: DirectPrinterTransport | null = null;
let activeDeviceName: string | null = null;
let isPrintingFlag = false;
let disconnectListenerRegistered = false;

type StatusListener = (status: DirectPrinterStatus) => void;
const statusListeners = new Set<StatusListener>();

function getSerialApi(): SerialNavigatorLike | null {
  if (typeof navigator === 'undefined') return null;
  try {
    const nav = navigator as unknown as { serial?: SerialNavigatorLike };
    if (nav && nav.serial && typeof nav.serial.requestPort === 'function') {
      return nav.serial;
    }
  } catch {
    return null;
  }
  return null;
}

function getUsbApi(): USBNavigatorLike | null {
  if (typeof navigator === 'undefined') return null;
  try {
    const nav = navigator as unknown as { usb?: USBNavigatorLike };
    if (nav && nav.usb && typeof nav.usb.requestDevice === 'function') {
      return nav.usb;
    }
  } catch {
    return null;
  }
  return null;
}

export function getDirectPrinterStatus(): DirectPrinterStatus {
  const usbSupported = Boolean(getUsbApi());
  const serialSupported = Boolean(getSerialApi());
  const connected = Boolean(
    (activeTransport === 'usb' && activeUsbDevice) ||
    (activeTransport === 'serial' && activeSerialPort)
  );
  return {
    usbSupported,
    serialSupported,
    supported: usbSupported || serialSupported,
    connected,
    transport: connected ? activeTransport : null,
    deviceName: connected ? activeDeviceName : null,
    isPrinting: isPrintingFlag,
  };
}

function notifyStatusListeners() {
  const snapshot = getDirectPrinterStatus();
  statusListeners.forEach(listener => listener(snapshot));
}

export function subscribeDirectPrinter(listener: StatusListener): () => void {
  statusListeners.add(listener);
  listener(getDirectPrinterStatus());
  return () => {
    statusListeners.delete(listener);
  };
}

function resolveUsbOutEndpoint(device: USBDeviceLike): { interfaceNumber: number; endpointNumber: number } | null {
  const config = device.configuration;
  if (!config || !Array.isArray(config.interfaces)) return null;

  // Prefer USB Printer Class (7) interface first, otherwise any interface with an OUT endpoint
  const orderedInterfaces = [...config.interfaces].sort((a, b) => {
    const aPrinter = a.alternates.some(alt => alt.interfaceClass === 7) ? 0 : 1;
    const bPrinter = b.alternates.some(alt => alt.interfaceClass === 7) ? 0 : 1;
    return aPrinter - bPrinter;
  });

  for (const iface of orderedInterfaces) {
    for (const alt of iface.alternates) {
      const outEp = alt.endpoints.find(ep => ep.direction === 'out');
      if (outEp) {
        return {
          interfaceNumber: iface.interfaceNumber,
          endpointNumber: outEp.endpointNumber,
        };
      }
    }
  }
  return null;
}

async function activateUsbDevice(device: USBDeviceLike): Promise<void> {
  if (!device.opened) {
    await device.open();
  }
  if (!device.configuration) {
    await device.selectConfiguration(1);
  }
  const ep = resolveUsbOutEndpoint(device);
  if (!ep) {
    throw new Error('No printable USB OUT endpoint found on selected device.');
  }
  await device.claimInterface(ep.interfaceNumber);

  activeUsbDevice = device;
  activeUsbEndpoint = ep;
  activeSerialPort = null;
  activeTransport = 'usb';
  const label = [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim();
  activeDeviceName = label || `USB POS Printer (${device.vendorId.toString(16)})`;

  try {
    localStorage.setItem(PREF_TRANSPORT_KEY, 'usb');
  } catch {
    // ignore storage quota errors
  }

  const usb = getUsbApi();
  if (usb && !disconnectListenerRegistered && typeof usb.addEventListener === 'function') {
    disconnectListenerRegistered = true;
    usb.addEventListener('disconnect', (ev) => {
      if (ev?.device && ev.device === activeUsbDevice) {
        activeUsbDevice = null;
        activeUsbEndpoint = null;
        if (activeTransport === 'usb') {
          activeTransport = null;
          activeDeviceName = null;
          notifyStatusListeners();
        }
      }
    });
  }

  notifyStatusListeners();
}

async function activateSerialPort(port: SerialPortLike): Promise<void> {
  if (!port.writable) {
    await port.open({ baudRate: 9600 });
  }
  activeSerialPort = port;
  activeUsbDevice = null;
  activeUsbEndpoint = null;
  activeTransport = 'serial';
  const info = typeof port.getInfo === 'function' ? port.getInfo() : {};
  activeDeviceName = info?.usbVendorId
    ? `Serial POS (${info.usbVendorId.toString(16).toUpperCase()})`
    : 'Serial / Bluetooth POS Printer';

  try {
    localStorage.setItem(PREF_TRANSPORT_KEY, 'serial');
  } catch {
    // ignore storage quota errors
  }

  if (typeof port.addEventListener === 'function') {
    port.addEventListener('disconnect', () => {
      if (activeSerialPort === port) {
        activeSerialPort = null;
        if (activeTransport === 'serial') {
          activeTransport = null;
          activeDeviceName = null;
          notifyStatusListeners();
        }
      }
    });
  }

  notifyStatusListeners();
}

export async function tryAutoReconnectDirectPrinter(): Promise<boolean> {
  if (getDirectPrinterStatus().connected) return true;

  let preferred: string | null = null;
  try {
    preferred = localStorage.getItem(PREF_TRANSPORT_KEY);
  } catch {
    preferred = null;
  }

  const order: DirectPrinterTransport[] =
    preferred === 'serial' ? ['serial', 'usb'] : ['usb', 'serial'];

  for (const transport of order) {
    if (transport === 'usb') {
      const usb = getUsbApi();
      if (!usb) continue;
      try {
        const devices = await usb.getDevices();
        if (devices.length > 0) {
          await activateUsbDevice(devices[0]);
          return true;
        }
      } catch {
        // Ignore auto-reconnect failures
      }
    } else {
      const serial = getSerialApi();
      if (!serial) continue;
      try {
        const ports = await serial.getPorts();
        if (ports.length > 0) {
          await activateSerialPort(ports[0]);
          return true;
        }
      } catch {
        // Ignore auto-reconnect failures
      }
    }
  }

  return false;
}

export async function connectUsbPrinter(): Promise<DirectConnectResult> {
  const usb = getUsbApi();
  if (!usb) {
    return { success: false, error: 'WebUSB is not supported in this browser.' };
  }
  try {
    const device = await usb.requestDevice({ filters: THERMAL_USB_FILTERS });
    await activateUsbDevice(device);
    return {
      success: true,
      transport: 'usb',
      deviceName: activeDeviceName || 'USB POS Printer',
    };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotFoundError') {
      return { success: false, cancelled: true };
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : 'USB printer connection failed.',
    };
  }
}

export async function connectSerialPrinter(): Promise<DirectConnectResult> {
  const serial = getSerialApi();
  if (!serial) {
    return { success: false, error: 'Web Serial is not supported in this browser.' };
  }
  try {
    const port = await serial.requestPort();
    await activateSerialPort(port);
    return {
      success: true,
      transport: 'serial',
      deviceName: activeDeviceName || 'Serial POS Printer',
    };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotFoundError') {
      return { success: false, cancelled: true };
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Serial printer connection failed.',
    };
  }
}

export async function disconnectDirectPrinter(): Promise<void> {
  if (activeUsbDevice) {
    try {
      if (activeUsbEndpoint && typeof activeUsbDevice.releaseInterface === 'function') {
        await activeUsbDevice.releaseInterface(activeUsbEndpoint.interfaceNumber);
      }
      if (activeUsbDevice.opened) {
        await activeUsbDevice.close();
      }
    } catch {
      // ignore close errors
    }
  }
  if (activeSerialPort) {
    try {
      await activeSerialPort.close();
    } catch {
      // ignore close errors
    }
  }

  activeUsbDevice = null;
  activeUsbEndpoint = null;
  activeSerialPort = null;
  activeTransport = null;
  activeDeviceName = null;
  notifyStatusListeners();
}

/**
 * Pure ESC/POS GS v 0 raster encoder converting RGBA pixel rows into 1-bit monochrome printer commands.
 * Slices tall receipts into <= 255px bands so low-RAM 58mm & 80mm printers never overflow buffers.
 */
export function encodeMonochromeRowsToEscPosRaster(
  rgbaPixels: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 195
): Uint8Array {
  if (width <= 0 || height <= 0) {
    return new Uint8Array([0x1b, 0x40]);
  }

  const bytesPerRow = Math.ceil(width / 8);
  const xL = bytesPerRow & 0xff;
  const xH = (bytesPerRow >> 8) & 0xff;
  const maxSliceHeight = 255;

  const chunks: number[] = [];
  // ESC @ (Initialize printer)
  chunks.push(0x1b, 0x40);

  for (let startY = 0; startY < height; startY += maxSliceHeight) {
    const sliceHeight = Math.min(maxSliceHeight, height - startY);
    const yL = sliceHeight & 0xff;
    const yH = (sliceHeight >> 8) & 0xff;

    // GS v 0 m xL xH yL yH (m=0 normal density)
    chunks.push(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);

    for (let y = startY; y < startY + sliceHeight; y++) {
      for (let byteX = 0; byteX < bytesPerRow; byteX++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = byteX * 8 + bit;
          if (x < width) {
            const idx = (y * width + x) * 4;
            const r = rgbaPixels[idx];
            const g = rgbaPixels[idx + 1];
            const b = rgbaPixels[idx + 2];
            const a = rgbaPixels[idx + 3];
            const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
            if (a > 40 && luminance < threshold) {
              byteVal |= 1 << (7 - bit);
            }
          }
        }
        chunks.push(byteVal);
      }
    }
  }

  // Feed 4 lines past tear bar + partial cut (GS V 66 3)
  chunks.push(0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x03);
  return new Uint8Array(chunks);
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export function renderReceiptToCanvas(
  receipt: PopulatedThermalReceiptState,
  paperMode: '80mm' | '58mm' = '80mm',
  language?: ReceiptLanguage
): HTMLCanvasElement {
  const activeLanguage = resolveActiveReceiptLanguage(language ?? receipt.language);
  const rt = getReceiptTranslations(activeLanguage);
  const isMini = paperMode === '58mm';
  const width = isMini ? 384 : 576;
  const pad = isMini ? 10 : 16;
  const contentWidth = width - pad * 2;
  const monoFont =
    activeLanguage === 'bn'
      ? "'Noto Sans Bengali', 'JetBrains Mono', sans-serif"
      : "'JetBrains Mono', 'Noto Sans Bengali', monospace";

  const localizedSerial = formatReceiptNumber(receipt.dailyInvoiceSerial, activeLanguage);
  const localizedDate = receipt.timestampMs
    ? formatReceiptTimestamp(new Date(receipt.timestampMs), activeLanguage)
    : activeLanguage === 'bn'
      ? formatReceiptNumber(receipt.formattedDate, 'bn')
      : receipt.formattedDate;
  const lineItems = resolveReceiptItems(receipt);
  const totalQtySummaryText = formatReceiptTotalQtySummary(lineItems, activeLanguage);
  const localizedPaymentMode = formatPaymentMode(receipt.modeOfPayment, activeLanguage);

  // Measure pass on temporary canvas
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 1400;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize receipt raster canvas.');
  }

  const fsBrand = isMini ? 24 : 30;
  const fsSub = isMini ? 16 : 20;
  const fsMemo = isMini ? 19 : 24;
  const fsBody = isMini ? 16 : 20;
  const fsSmall = isMini ? 14 : 17;
  const lineGap = isMini ? 6 : 7;

  const drawPass = (measureOnly: boolean): number => {
    if (!measureOnly) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000000';
      ctx.textBaseline = 'top';
    }

    let y = pad;

    const drawCentered = (txt: string, size: number, bold = false) => {
      ctx.font = `${bold ? '800 ' : '600 '}${size}px ${monoFont}`;
      const lines = wrapCanvasText(ctx, txt, contentWidth);
      for (const line of lines) {
        if (!measureOnly) {
          ctx.textAlign = 'center';
          ctx.fillText(line, width / 2, y);
        }
        y += size + lineGap;
      }
    };

    const drawLeftRight = (left: string, right: string, size: number, boldLeft = false, boldRight = false) => {
      ctx.font = `${boldRight ? '800 ' : '600 '}${size}px ${monoFont}`;
      const rightW = ctx.measureText(right).width;
      ctx.font = `${boldLeft ? '800 ' : '600 '}${size}px ${monoFont}`;
      if (!measureOnly) {
        ctx.textAlign = 'left';
        ctx.fillText(left, pad, y, Math.max(40, contentWidth - rightW - 8));
        ctx.font = `${boldRight ? '800 ' : '600 '}${size}px ${monoFont}`;
        ctx.textAlign = 'right';
        ctx.fillText(right, width - pad, y);
      }
      y += size + lineGap;
    };

    const drawDottedRule = () => {
      y += 4;
      if (!measureOnly) {
        ctx.save();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pad, y);
        ctx.lineTo(width - pad, y);
        ctx.stroke();
        ctx.restore();
      }
      y += 8;
    };

    // Store Header
    drawCentered(rt.brandName, fsBrand, true);
    drawCentered(rt.address, fsSub, false);
    drawCentered(rt.contact, fsSub, false);
    y += 2;
    drawCentered(rt.salesMemo, fsMemo, true);
    if (!measureOnly) {
      ctx.font = `800 ${fsMemo}px ${monoFont}`;
      const memoW = Math.min(contentWidth, ctx.measureText(rt.salesMemo).width);
      ctx.fillRect((width - memoW) / 2, y - 4, memoW, 2);
    }
    y += 6;

    // Metadata
    drawLeftRight(rt.spLabel, receipt.productNameOrSP, fsBody, true, true);
    drawLeftRight(rt.dateLabel, localizedDate, fsBody, true, false);
    drawLeftRight(
      `${rt.invoiceShortLabel} #${localizedSerial}`,
      `${rt.billShortLabel} ${receipt.uniqueBillRecordNo}`,
      fsBody,
      true,
      true
    );

    drawDottedRule();

    // Table Header
    const colIdxW = Math.round(contentWidth * 0.08);
    const colQtyW = Math.round(contentWidth * 0.16);
    const colUnitW = Math.round(contentWidth * 0.21);
    const colTotW = Math.round(contentWidth * 0.22);
    const colSkuW = contentWidth - colIdxW - colQtyW - colUnitW - colTotW;

    ctx.font = `800 ${fsBody}px ${monoFont}`;
    if (!measureOnly) {
      ctx.textAlign = 'left';
      ctx.fillText(rt.colIndex, pad, y);
      ctx.fillText(rt.colItemSku, pad + colIdxW, y);
      ctx.textAlign = 'center';
      ctx.fillText(rt.colQty, pad + colIdxW + colSkuW + colQtyW / 2, y);
      ctx.textAlign = 'right';
      ctx.fillText(rt.colUnitPrice, pad + colIdxW + colSkuW + colQtyW + colUnitW, y);
      ctx.fillText(rt.colTotalShort, width - pad, y);
    }
    y += fsBody + lineGap;
    drawDottedRule();

    // Item Rows (all items with wrapped name/SKU)
    lineItems.forEach((item, idx) => {
      const rowIndexStr = formatReceiptNumber(idx + 1, activeLanguage);
      const rowQtyStr = formatReceiptLineQty(item, activeLanguage);
      const descText = item.productName
        ? `${item.productName} — ${item.sku}${item.spec ? ` (${item.spec})` : ''}`
        : item.sku;

      ctx.font = `600 ${fsBody}px ${monoFont}`;
      const skuLines = wrapCanvasText(ctx, descText, Math.max(80, colSkuW - 8));
      if (!measureOnly) {
        ctx.textAlign = 'left';
        ctx.fillText(rowIndexStr, pad, y);
        skuLines.forEach((line, lineIdx) => {
          ctx.font = `${lineIdx === 0 && item.productName ? '700 ' : '600 '}${fsBody}px ${monoFont}`;
          ctx.fillText(line, pad + colIdxW, y + lineIdx * (fsBody + 3));
        });
        ctx.font = `700 ${fsBody}px ${monoFont}`;
        ctx.textAlign = 'center';
        ctx.fillText(rowQtyStr, pad + colIdxW + colSkuW + colQtyW / 2, y, Math.max(24, colQtyW - 4));
        ctx.font = `600 ${fsBody}px ${monoFont}`;
        ctx.textAlign = 'right';
        ctx.fillText(
          formatMoney(item.unitPrice, activeLanguage),
          pad + colIdxW + colSkuW + colQtyW + colUnitW,
          y
        );
        ctx.font = `800 ${fsBody}px ${monoFont}`;
        ctx.fillText(formatMoney(item.totalLinePrice, activeLanguage), width - pad, y);
      }
      y += Math.max(1, skuLines.length) * (fsBody + 3) + 5;
    });

    if (lineItems.length > 1) {
      drawLeftRight(
        activeLanguage === 'bn'
          ? `মোট আইটেম: ${formatReceiptNumber(lineItems.length, activeLanguage)}`
          : `Items: ${lineItems.length}`,
        totalQtySummaryText,
        fsSmall,
        true,
        true
      );
    }
    drawDottedRule();

    // Financial Summary
    const drawSummaryRow = (label: string, val: number) => {
      const valStr = formatMoney(val, activeLanguage);
      const valColW = isMini ? 96 : 134;
      if (!measureOnly) {
        ctx.textAlign = 'right';
        ctx.font = `600 ${fsBody}px ${monoFont}`;
        ctx.fillText(label, width - pad - valColW, y);
        ctx.font = `700 ${fsBody}px ${monoFont}`;
        ctx.fillText(valStr, width - pad, y);
      }
      y += fsBody + lineGap - 1;
    };

    drawSummaryRow(rt.subTotalLabel, receipt.subTotal);
    drawSummaryRow(rt.discountLabel, receipt.discount);
    drawSummaryRow(rt.amountDueLabel, receipt.amountDue);
    drawSummaryRow(rt.receiveAmountLabel, receipt.receiveAmount);
    drawSummaryRow(rt.cashAmountLabel, receipt.cashAmount);
    drawSummaryRow(rt.cardAmountLabel, receipt.cardAmount);
    drawSummaryRow(rt.changeLabel, receipt.change);

    drawDottedRule();

    drawLeftRight(
      `${rt.payShortLabel} ${localizedPaymentMode}`,
      `${rt.grandTotalLabel} ${formatMoney(receipt.grandTotal, activeLanguage)}`,
      fsMemo,
      true,
      true
    );

    drawDottedRule();

    // Footer policies
    ctx.font = `600 ${fsSmall}px ${monoFont}`;
    for (const policy of [rt.policy1, rt.policy2]) {
      const pLines = wrapCanvasText(ctx, policy, contentWidth);
      for (const line of pLines) {
        if (!measureOnly) {
          ctx.textAlign = 'left';
          ctx.fillText(line, pad, y);
        }
        y += fsSmall + 4;
      }
    }
    y += 4;
    drawCentered(rt.thankYou, fsBody, true);
    ctx.font = `600 ${fsSmall}px ${monoFont}`;
    if (!measureOnly) {
      ctx.textAlign = 'left';
      ctx.fillText(`${rt.printDateLabel} ${localizedDate}`, pad, y);
    }
    y += fsSmall + pad + 16;

    return y;
  };

  const finalHeight = Math.max(240, drawPass(true));
  canvas.height = finalHeight;
  drawPass(false);
  return canvas;
}

async function sendBytesInChunks(
  bytes: Uint8Array,
  writerFn: (chunk: Uint8Array) => Promise<void>
): Promise<void> {
  const chunkSize = 512;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.slice(offset, offset + chunkSize);
    await writerFn(chunk);
    if ((offset / chunkSize) % 8 === 7) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}

export async function sendEscPosToConnectedPrinter(bytes: Uint8Array): Promise<void> {
  if (activeTransport === 'usb' && activeUsbDevice && activeUsbEndpoint) {
    const dev = activeUsbDevice;
    const ep = activeUsbEndpoint.endpointNumber;
    await sendBytesInChunks(bytes, async (chunk) => {
      await dev.transferOut(ep, chunk);
    });
    return;
  }

  if (activeTransport === 'serial' && activeSerialPort) {
    const port = activeSerialPort;
    if (!port.writable) {
      await port.open({ baudRate: 9600 });
    }
    if (!port.writable) {
      throw new Error('Serial printer stream is unavailable.');
    }
    const writer = port.writable.getWriter();
    try {
      await sendBytesInChunks(bytes, async (chunk) => {
        await writer.write(chunk);
      });
    } finally {
      writer.releaseLock();
    }
    return;
  }

  throw new Error('No direct hardware printer is currently connected.');
}

export async function printReceiptDirectly(
  receipt: PopulatedThermalReceiptState,
  paperMode: '80mm' | '58mm' | 'A4' = '80mm',
  language?: ReceiptLanguage
): Promise<DirectPrintResult> {
  if (paperMode === 'A4') {
    return { printed: false };
  }

  if (!getDirectPrinterStatus().connected) {
    const reconnected = await tryAutoReconnectDirectPrinter();
    if (!reconnected) {
      return { printed: false };
    }
  }

  const currentStatus = getDirectPrinterStatus();
  if (!currentStatus.connected) {
    return { printed: false };
  }

  isPrintingFlag = true;
  notifyStatusListeners();

  try {
    const canvas = renderReceiptToCanvas(
      receipt,
      paperMode === '58mm' ? '58mm' : '80mm',
      language
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { printed: false, error: 'Canvas context unavailable.' };
    }
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const escPosBytes = encodeMonochromeRowsToEscPosRaster(
      imgData.data,
      canvas.width,
      canvas.height
    );
    await sendEscPosToConnectedPrinter(escPosBytes);
    return {
      printed: true,
      deviceName: currentStatus.deviceName || undefined,
      transport: currentStatus.transport || undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Direct printer write failed.';
    return {
      printed: false,
      deviceName: currentStatus.deviceName || undefined,
      transport: currentStatus.transport || undefined,
      error: msg,
    };
  } finally {
    isPrintingFlag = false;
    notifyStatusListeners();
  }
}
