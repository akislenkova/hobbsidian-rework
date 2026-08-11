"use client";

import { Streamdown } from "streamdown";
import "streamdown/styles.css";

export function MarkdownViewer({ content }: { content: string }) {
  return (
    <div className="prose max-w-none dark:prose-invert">
      <Streamdown mode="static">{content}</Streamdown>
    </div>
  );
}
