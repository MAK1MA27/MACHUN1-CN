import type { ReactNode } from "react";
import "./WorkspaceSection.css";

export function WorkspaceSection({ id, title, className, children }: {
  id: string;
  title: string;
  className: string;
  children: ReactNode;
}) {
  return <section className={`${className} workspace-section`} aria-labelledby={id}>
    <h2 id={id} className="workspace-section-heading">{title}</h2>
    <div id={`${id}-content`} className="workspace-section-content">{children}</div>
  </section>;
}
