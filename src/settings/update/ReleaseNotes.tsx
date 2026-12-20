import { parseReleaseNotes, type ReleaseInline } from "./release-notes";
import { links } from "../../platform/ipc";

function inlines(items: ReleaseInline[]) {
  return items.map((item, index) => {
    if (item.type === "code") return <code key={index}>{item.value}</code>;
    if (item.type === "strong")
      return <strong key={index}>{item.value}</strong>;
    if (item.type === "link")
      return (
        <a
          key={index}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            event.preventDefault();
            void links.openWebLink(item.href);
          }}
        >
          {item.value}
        </a>
      );
    return item.value;
  });
}

/** Remote release notes rendered as React elements: no HTML string and no
 *  unsafe URL can reach the WebView. */
export function ReleaseNotes({
  markdown,
  className = "",
}: {
  markdown: string;
  className?: string;
}) {
  const blocks = parseReleaseNotes(markdown);
  if (!blocks.length) return null;
  return (
    <div className={`release-notes ${className}`.trim()}>
      {blocks.map((block, index) => {
        if (block.kind === "heading") {
          const Tag = block.level === 1 ? "h3" : "h4";
          return (
            <Tag key={index} className={`release-notes-h level-${block.level}`}>
              {inlines(block.inlines)}
            </Tag>
          );
        }
        if (block.kind === "list")
          return (
            <ul key={index} className="release-notes-list">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{inlines(item)}</li>
              ))}
            </ul>
          );
        if (block.kind === "divider")
          return <hr key={index} className="release-notes-divider" />;
        return (
          <p key={index} className="release-notes-p">
            {inlines(block.inlines)}
          </p>
        );
      })}
    </div>
  );
}
