/**
 * Product barcodes (see NUTRIFLOW_BACKEND API.md, «Товары по штрихкоду»).
 *
 * The server validates the check digit and turns UPC-A into EAN-13 itself, so
 * a code is sent as scanned — except UPC-E: that is a compressed UPC-A the
 * server does not know how to expand (and 8 digits would read as EAN-8), so
 * it is expanded to its 12-digit UPC-A here.
 */

/** Camera barcode types worth scanning on food packaging. */
export const PRODUCT_BARCODE_TYPES = ['ean13', 'ean8', 'upc_a', 'upc_e'];

const VALID_LENGTHS = [8, 12, 13, 14];

function gtinCheckDigit(body) {
  let sum = 0;
  [...body].reverse().forEach((digit, index) => {
    sum += Number(digit) * (index % 2 === 0 ? 3 : 1);
  });
  return String((10 - (sum % 10)) % 10);
}

/**
 * UPC-E (8 digits: number system, 6 data digits, check digit; scanners may
 * also report 6 or 7 digits without the number system / check digit) →
 * UPC-A (12 digits). Returns the input unchanged if it isn't UPC-E-shaped.
 */
export function expandUpcE(code) {
  let digits = String(code ?? '').trim();
  if (!/^\d+$/.test(digits) || digits.length < 6 || digits.length > 8) return digits;
  if (digits.length === 6) digits = `0${digits}`;
  const scannedCheck = digits[7];

  const numberSystem = digits[0];
  const [d1, d2, d3, d4, d5, d6] = digits.slice(1, 7);
  let body;
  if (d6 === '0' || d6 === '1' || d6 === '2') body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;

  const withoutCheck = `${numberSystem}${body}`;
  // Keep the scanned check digit when there is one — UPC-E and its UPC-A share it.
  const check = scannedCheck ?? gtinCheckDigit(withoutCheck);
  return `${withoutCheck}${check}`;
}

/** What to send to the server for a camera scan result `{ type, data }`. */
export function codeFromScan({ type, data }) {
  const code = String(data ?? '').trim();
  return type === 'upc_e' ? expandUpcE(code) : code;
}

/** Digits only, without spaces/dashes people type from the label. */
export function cleanTypedBarcode(text) {
  return String(text ?? '').replace(/[\s-]/g, '');
}

/** Whether a typed code is worth sending: digits of a GTIN length. The server checks the rest. */
export function isPlausibleBarcode(code) {
  return /^\d+$/.test(code) && VALID_LENGTHS.includes(code.length);
}
