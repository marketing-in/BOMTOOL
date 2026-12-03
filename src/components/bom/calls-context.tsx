"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { markNotProblem } from "@/app/(app)/boms/problem-actions";

/** The plain reason a "not a problem" carries when the reviewer gives none. */
export const NOT_A_PROBLEM = "Not a problem";

type Calls = {
  revisionId: string;
  /** The reader may make calls (engineering, quality, purchasing). */
  mayCall: boolean;
  /** Flag key → why it is not a problem (Validation's accepted calls). */
  accepted: Map<string, string | null>;
  /** Keys being saved right now. */
  saving: Set<string>;
  /** Marks the flags not a problem (`on`) or takes that back. Shown at once; saved behind it. */
  mark: (keys: string[], on: boolean) => Promise<void>;
};

const CallsContext = createContext<Calls | null>(null);

/**
 * The reviewer's "not a problem" calls for one BoM revision, held in the page (Phase 68): the footprint check and the
 * mismatches below it read them and change at once when a call is made, and the call is saved behind (as Validation's
 * accepted call on the same key). The page does not wait for a refresh of its server parts to show a call.
 */
export function CallsProvider({ revisionId, initial, mayCall, children }: { revisionId: string; initial: [string, string | null][]; mayCall: boolean; children: React.ReactNode }) {
  const [accepted, setAccepted] = useState(() => new Map(initial));
  const [saving, setSaving] = useState<Set<string>>(() => new Set());
  const now = useRef(accepted);
  now.current = accepted;
  const mark = useCallback(
    async (keys: string[], on: boolean) => {
      const list = [...new Set(keys)];
      if (!list.length) return;
      const before = now.current;
      const next = new Map(before);
      for (const k of list) if (on) next.set(k, next.get(k) ?? NOT_A_PROBLEM);
      else next.delete(k);
      setAccepted(next);
      setSaving((s) => new Set([...s, ...list]));
      try {
        const r = await markNotProblem(revisionId, list, on);
        if (r.error) {
          setAccepted(before);
          alert(r.error);
        }
      } catch {
        setAccepted(before);
        alert("The call could not be saved. Check the connection and try again.");
      } finally {
        setSaving((s) => {
          const next = new Set(s);
          for (const k of list) next.delete(k);
          return next;
        });
      }
    },
    [revisionId],
  );
  const value = useMemo(() => ({ revisionId, mayCall, accepted, saving, mark }), [revisionId, mayCall, accepted, saving, mark]);
  return <CallsContext.Provider value={value}>{children}</CallsContext.Provider>;
}

/** The calls of the page (without a provider: none, and no one may make them). */
export function useCalls(): Calls {
  return useContext(CallsContext) ?? { revisionId: "", mayCall: false, accepted: new Map(), saving: new Set(), mark: async () => {} };
}
