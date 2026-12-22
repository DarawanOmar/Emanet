/**
 * Cuts a stream of chunks into blocks of whole lines. A line can be hundreds
 * of megabytes (a file kept in a BLOB), so its pieces are joined once, when
 * it ends, not again for every chunk.
 */
export class LineBlocks {
  private parts: Buffer[] = [];

  /** The whole lines that `chunk` completes, or null when the line goes on. */
  push(chunk: Buffer): Buffer | null {
    const end = chunk.lastIndexOf(10);
    if (end < 0) {
      this.parts.push(chunk);
      return null;
    }
    const head = chunk.subarray(0, end + 1);
    const block = this.parts.length ? Buffer.concat([...this.parts, head]) : head;
    this.parts = end + 1 < chunk.length ? [chunk.subarray(end + 1)] : [];
    return block;
  }

  /** What's left after the last line break. */
  rest(): Buffer {
    const rest = Buffer.concat(this.parts);
    this.parts = [];
    return rest;
  }
}
