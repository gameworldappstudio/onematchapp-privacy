export function utf8ByteLength(value: string) {
  return unescape(encodeURIComponent(value)).length;
}

export function trimToUtf8Bytes(value: string, maxBytes: number) {
  if (utf8ByteLength(value) <= maxBytes) {
    return value;
  }
  let result = value;
  while (result.length > 0 && utf8ByteLength(result) > maxBytes) {
    result = result.slice(0, -1);
  }
  return result;
}
