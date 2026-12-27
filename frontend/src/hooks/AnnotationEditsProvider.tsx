import { type ReactNode } from "react";
import { AnnotationEditsContext, useSessionEdits } from "./useAnnotationEdits";

/** Keep queued writes across page changes, but never across logins. */
export function AnnotationEditsProvider({ children }: { children: ReactNode }) {
  const edits = useSessionEdits();
  return <AnnotationEditsContext.Provider value={edits}>{children}</AnnotationEditsContext.Provider>;
}
