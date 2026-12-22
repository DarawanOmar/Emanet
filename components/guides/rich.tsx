import { Fragment, type ReactNode } from "react";

/**
 * A guide's sentence with the provider's own words marked up:
 * **Create a Bucket** → a button or label (bold, isolated so an English
 * label keeps its order inside Kurdish and Arabic text), `us-west-004` → a
 * value to type or copy (monospace, left-to-right).
 */
export function Rich({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|`(.+?)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    if (match[1] !== undefined) {
      parts.push(
        <b key={at} className="font-semibold text-ink">
          <bdi>{match[1]}</bdi>
        </b>,
      );
    } else {
      parts.push(
        <code key={at} className="code rounded-md bg-surface-2 px-1.5 py-0.5">
          {match[2]}
        </code>,
      );
    }
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <Fragment>{parts}</Fragment>;
}
