"use client";
import { useActionState, type ReactNode } from "react";
import type { ActionState } from "../app/actions";

type Props = {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
  id?: string;
};

export function ActionForm({ action, children, className, id }: Props) {
  const [state, dispatch, pending] = useActionState(action, {});
  return (
    <form action={dispatch} className={className} id={id} aria-busy={pending}>
      <fieldset disabled={pending} className="contents">{children}</fieldset>
      <div aria-live="polite" className="w-full basis-full">
        {state.ok && <p className="text-good">{state.ok}</p>}
        {state.error && <p className="text-bad">{state.error}</p>}
        {state.link && (
          <input readOnly value={state.link} aria-label="Collegamento di invito" className="mt-1 w-full font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()} />
        )}
      </div>
    </form>
  );
}
