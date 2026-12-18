import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { parseMessageSegments } from '../../utils/markdownBlocks';
import type { ChatCodeBlock } from '../../types/studio';

interface CodeBlockCardProps {
  code: string;
  language?: string;
  filePath?: string;
  copyLabel: string;
  copiedLabel: string;
  onCopied?: () => void;
}

const CodeBlockCard: React.FC<CodeBlockCardProps> = ({
  code,
  language,
  filePath,
  copyLabel,
  copiedLabel,
  onCopied,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  return (
    <div className="my-2 rounded-lg bg-[#0E0E12] border border-[#262630] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#14141A] border-b border-[#262630] text-[11px] text-[#9C9CA8]">
        <span className="font-mono truncate">
          {filePath ? `${filePath}${language ? ` · ${language}` : ''}` : language || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? copiedLabel : copyLabel}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1B1B22] hover:bg-[#262630] text-[#D4D4DC] hover:text-white transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#20B8A8]" />
              <span>{copiedLabel}</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>{copyLabel}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 text-xs font-mono leading-relaxed text-[#E4E4EC] overflow-x-auto">
        <code>{code}</code>
      </pre>
    </div>
  );
};

interface MessageContentProps {
  content: string;
  codeBlock?: ChatCodeBlock;
  copyLabel: string;
  copiedLabel: string;
  onCopied?: () => void;
  trailingCursor?: React.ReactNode;
}

export const MessageContent: React.FC<MessageContentProps> = ({
  content,
  codeBlock,
  copyLabel,
  copiedLabel,
  onCopied,
  trailingCursor,
}) => {
  const segments = useMemo(() => parseMessageSegments(content), [content]);

  return (
    <div className="min-w-0">
      {segments.map((seg, i) => {
        const isLast = i === segments.length - 1;
        if (seg.type === 'code') {
          return (
            <CodeBlockCard
              key={`code-${i}`}
              code={seg.code}
              language={seg.language}
              copyLabel={copyLabel}
              copiedLabel={copiedLabel}
              onCopied={onCopied}
            />
          );
        }
        return (
          <span key={`txt-${i}`} className="whitespace-pre-wrap break-words">
            {seg.text}
            {isLast && !codeBlock ? trailingCursor : null}
          </span>
        );
      })}
      {codeBlock && codeBlock.code && (
        <CodeBlockCard
          code={codeBlock.code}
          language={codeBlock.language}
          filePath={codeBlock.filePath}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          onCopied={onCopied}
        />
      )}
    </div>
  );
};
