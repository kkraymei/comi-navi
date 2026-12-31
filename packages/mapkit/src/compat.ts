/**
 * PDF.js 的 legacy 版本仍以 Chrome 118 以后为目标，而安装包支持到 WebView 105。
 * 这里只补上读取文字与图形会用到、且它自己没有补的几项；页面与 PDF Worker 都要先载入本文件。
 */
const P = Promise as unknown as { withResolvers?: unknown };
P.withResolvers ??= function <T>(this: PromiseConstructor) {
  let resolve!: (v: T | PromiseLike<T>) => void, reject!: (e?: unknown) => void;
  const promise = new this<T>((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
};
const R = ReadableStream.prototype as unknown as { [Symbol.asyncIterator]?: () => AsyncGenerator<unknown> };
R[Symbol.asyncIterator] ??= async function* (this: ReadableStream) {
  const reader = this.getReader();
  try { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } } finally { reader.releaseLock(); }
} as () => AsyncGenerator<unknown>;
const B = ArrayBuffer.prototype as unknown as { transferToFixedLength?: unknown };
B.transferToFixedLength ??= function (this: ArrayBuffer, length = this.byteLength) {
  const to = new ArrayBuffer(length);
  new Uint8Array(to).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
  return to;
};

export {};
